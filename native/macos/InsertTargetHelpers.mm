#include <node_api.h>

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Foundation/Foundation.h>

#include <cstdint>
#include <deque>
#include <string>
#include <unordered_map>

namespace {

// Accessibility calls are synchronous IPC into another process. A hung target app must not stall
// Saywave's main thread for the system default of several seconds.
constexpr float kMessagingTimeoutSeconds = 0.25f;
// Saywave only ever needs the most recent Stop & Insert target. A small cap keeps a missed release
// from accumulating references to other applications' UI elements.
constexpr size_t kMaxRetainedElements = 4;
constexpr int kMaxAncestorDepth = 64;
// The parent walk runs while Stop & Insert waits. A slow app that answers each query just inside
// the per-call timeout must still not hold the stop for long; running out of budget leaves the
// ancestry unknown, which the policy treats as ineligible.
constexpr CFAbsoluteTime kAncestorWalkBudgetSeconds = 0.3;

std::unordered_map<uint32_t, AXUIElementRef> gElements;
std::deque<uint32_t> gElementOrder;
uint32_t gNextElementId = 1;

void ReleaseElementId(uint32_t elementId) {
  auto found = gElements.find(elementId);
  if (found == gElements.end()) return;
  CFRelease(found->second);
  gElements.erase(found);
  for (auto it = gElementOrder.begin(); it != gElementOrder.end(); ++it) {
    if (*it == elementId) {
      gElementOrder.erase(it);
      break;
    }
  }
}

uint32_t RetainElement(AXUIElementRef element) {
  while (gElementOrder.size() >= kMaxRetainedElements) ReleaseElementId(gElementOrder.front());
  const uint32_t elementId = gNextElementId++;
  if (gNextElementId == 0) gNextElementId = 1;
  CFRetain(element);
  gElements[elementId] = element;
  gElementOrder.push_back(elementId);
  return elementId;
}

NSString* CopyStringAttribute(AXUIElementRef element, CFStringRef attribute) {
  CFTypeRef value = nullptr;
  if (AXUIElementCopyAttributeValue(element, attribute, &value) != kAXErrorSuccess ||
      value == nullptr) {
    return nil;
  }
  if (CFGetTypeID(value) != CFStringGetTypeID()) {
    CFRelease(value);
    return nil;
  }
  return CFBridgingRelease(value);
}

bool CopySelectedRange(AXUIElementRef element, CFRange* range) {
  CFTypeRef value = nullptr;
  if (AXUIElementCopyAttributeValue(element, kAXSelectedTextRangeAttribute, &value) !=
          kAXErrorSuccess ||
      value == nullptr) {
    return false;
  }
  bool ok = CFGetTypeID(value) == AXValueGetTypeID() &&
            AXValueGetValue(static_cast<AXValueRef>(value), kAXValueTypeCFRange, range);
  CFRelease(value);
  return ok;
}

napi_value NullValue(napi_env env) {
  napi_value value;
  napi_get_null(env, &value);
  return value;
}

napi_value StringValue(napi_env env, const char* text) {
  napi_value value;
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &value);
  return value;
}

napi_value BooleanValue(napi_env env, bool flag) {
  napi_value value;
  napi_get_boolean(env, flag, &value);
  return value;
}

napi_value OptionalStringValue(napi_env env, NSString* text) {
  return text == nil ? NullValue(env) : StringValue(env, text.UTF8String);
}

/**
 * Reports what the focused control is and where it sits, without deciding anything. The TypeScript
 * policy owns eligibility so it can be tested. `reachedApplication` is true only when the parent
 * walk ended at the application element; a failed lookup or exhausted depth leaves it false.
 */
napi_value DescribeFocusedControl(napi_env env, AXUIElementRef element) {
  napi_value facts;
  napi_create_object(env, &facts);
  napi_set_named_property(env, facts, "role",
                          OptionalStringValue(env, CopyStringAttribute(element, kAXRoleAttribute)));
  napi_set_named_property(
      env, facts, "subrole",
      OptionalStringValue(env, CopyStringAttribute(element, kAXSubroleAttribute)));
  napi_set_named_property(env, facts, "valueReadable",
                          BooleanValue(env, CopyStringAttribute(element, kAXValueAttribute) != nil));
  CFRange selection;
  napi_set_named_property(env, facts, "selectionReadable",
                          BooleanValue(env, CopySelectedRange(element, &selection)));
  Boolean settable = false;
  const bool settableKnown =
      AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute, &settable) ==
      kAXErrorSuccess;
  napi_set_named_property(env, facts, "selectedTextSettable",
                          BooleanValue(env, settableKnown && settable));

  napi_value ancestorRoles;
  napi_create_array(env, &ancestorRoles);
  uint32_t ancestorCount = 0;
  bool reachedApplication = false;
  AXUIElementRef current = element;
  CFRetain(current);
  const CFAbsoluteTime walkDeadline = CFAbsoluteTimeGetCurrent() + kAncestorWalkBudgetSeconds;
  for (int depth = 0; depth < kMaxAncestorDepth; ++depth) {
    if (CFAbsoluteTimeGetCurrent() > walkDeadline) break;
    CFTypeRef parent = nullptr;
    if (AXUIElementCopyAttributeValue(current, kAXParentAttribute, &parent) != kAXErrorSuccess ||
        parent == nullptr) {
      break;
    }
    if (CFGetTypeID(parent) != AXUIElementGetTypeID()) {
      CFRelease(parent);
      break;
    }
    CFRelease(current);
    current = static_cast<AXUIElementRef>(parent);
    // A messaging timeout belongs to the element it was set on; parents do not inherit it.
    AXUIElementSetMessagingTimeout(current, kMessagingTimeoutSeconds);
    NSString* role = CopyStringAttribute(current, kAXRoleAttribute);
    if (role == nil) break;
    napi_set_element(env, ancestorRoles, ancestorCount++, StringValue(env, role.UTF8String));
    if ([role isEqualToString:(__bridge NSString*)kAXApplicationRole]) {
      reachedApplication = true;
      break;
    }
  }
  CFRelease(current);
  napi_set_named_property(env, facts, "ancestorRoles", ancestorRoles);
  napi_set_named_property(env, facts, "reachedApplication", BooleanValue(env, reachedApplication));
  return facts;
}

bool ReadUint32Argument(napi_env env, napi_value value, uint32_t* result) {
  return napi_get_value_uint32(env, value, result) == napi_ok;
}

bool ReadInt32Argument(napi_env env, napi_value value, int32_t* result) {
  return napi_get_value_int32(env, value, result) == napi_ok;
}

NSString* ReadStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return nil;
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length) != napi_ok) {
    return nil;
  }
  buffer.resize(length);
  return [[NSString alloc] initWithBytes:buffer.data()
                                  length:buffer.size()
                                encoding:NSUTF8StringEncoding];
}

napi_value GetFrontmostProcessId(napi_env env, napi_callback_info) {
  NSRunningApplication* frontmost = NSWorkspace.sharedWorkspace.frontmostApplication;
  if (frontmost == nil) return NullValue(env);
  napi_value value;
  napi_create_int32(env, frontmost.processIdentifier, &value);
  return value;
}

const char* LookupCode(AXError error) {
  switch (error) {
    case kAXErrorSuccess:
      return "ok";
    case kAXErrorNoValue:
      return "no-focus";
    case kAXErrorCannotComplete:
      return "no-answer";
    case kAXErrorAPIDisabled:
      return "untrusted";
    default:
      return "error";
  }
}

/**
 * Called when recording starts. Apps built on Chromium (Chrome, and Electron apps such as Claude or
 * Slack) do not report which control has focus until an assistive app asks them to. Setting
 * Electron's documented AXManualAccessibility flag and making one focus query switches that on, so
 * it is ready by Stop & Insert. Apps that do not recognize the flag ignore it. Returns a status
 * code for diagnostics.
 */
napi_value PrepareFocusReporting(napi_env env, napi_callback_info) {
  if (!AXIsProcessTrusted()) return StringValue(env, "untrusted");
  NSRunningApplication* frontmost = NSWorkspace.sharedWorkspace.frontmostApplication;
  if (frontmost == nil) return StringValue(env, "no-app");
  AXUIElementRef application = AXUIElementCreateApplication(frontmost.processIdentifier);
  if (application == nullptr) return StringValue(env, "error");
  AXUIElementSetMessagingTimeout(application, kMessagingTimeoutSeconds);
  AXUIElementSetAttributeValue(application, CFSTR("AXManualAccessibility"), kCFBooleanTrue);
  CFTypeRef focused = nullptr;
  const AXError error =
      AXUIElementCopyAttributeValue(application, kAXFocusedUIElementAttribute, &focused);
  if (focused != nullptr) CFRelease(focused);
  CFRelease(application);
  return StringValue(env, LookupCode(error));
}

/**
 * Returns { processId, appName, elementId, focus } for the frontmost application. elementId and
 * focus are null when Accessibility is not granted or nothing is focused. The caller releases the
 * element when its policy rejects the control.
 */
napi_value CaptureFocusedTarget(napi_env env, napi_callback_info) {
  NSRunningApplication* frontmost = NSWorkspace.sharedWorkspace.frontmostApplication;
  if (frontmost == nil) return NullValue(env);
  const pid_t processId = frontmost.processIdentifier;

  napi_value result;
  napi_create_object(env, &result);
  napi_value pidValue;
  napi_create_int32(env, processId, &pidValue);
  napi_set_named_property(env, result, "processId", pidValue);
  NSString* appName = frontmost.localizedName;
  napi_set_named_property(env, result, "appName",
                          appName.length > 0 ? StringValue(env, appName.UTF8String)
                                             : NullValue(env));

  napi_value elementValue = NullValue(env);
  napi_value focusValue = NullValue(env);
  const char* lookup = "untrusted";
  // AXIsProcessTrusted never prompts; Saywave only requests Accessibility from its own setup flow.
  if (AXIsProcessTrusted()) {
    AXUIElementRef application = AXUIElementCreateApplication(processId);
    if (application != nullptr) {
      AXUIElementSetMessagingTimeout(application, kMessagingTimeoutSeconds);
      CFTypeRef focused = nullptr;
      const AXError error =
          AXUIElementCopyAttributeValue(application, kAXFocusedUIElementAttribute, &focused);
      lookup = LookupCode(error);
      if (error == kAXErrorSuccess && focused != nullptr) {
        if (CFGetTypeID(focused) == AXUIElementGetTypeID()) {
          AXUIElementRef element = static_cast<AXUIElementRef>(focused);
          AXUIElementSetMessagingTimeout(element, kMessagingTimeoutSeconds);
          focusValue = DescribeFocusedControl(env, element);
          napi_create_uint32(env, RetainElement(element), &elementValue);
        }
        CFRelease(focused);
      }
      CFRelease(application);
    }
  }
  napi_set_named_property(env, result, "elementId", elementValue);
  napi_set_named_property(env, result, "focus", focusValue);
  napi_set_named_property(env, result, "lookup", StringValue(env, lookup));
  return result;
}

/**
 * Writes text at the captured control's caret without activating its application and reports
 * { before, after, selectionLocation, selectionLength } so the caller can verify the result.
 * Returns null without writing when the control is gone or its value or caret cannot be read.
 */
napi_value InsertIntoElement(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  uint32_t elementId = 0;
  if (argc != 2 || !ReadUint32Argument(env, argv[0], &elementId)) return NullValue(env);
  NSString* text = ReadStringArgument(env, argv[1]);
  auto found = gElements.find(elementId);
  if (text == nil || text.length == 0 || found == gElements.end()) return NullValue(env);
  AXUIElementRef element = found->second;

  NSString* before = CopyStringAttribute(element, kAXValueAttribute);
  CFRange selection = CFRangeMake(kCFNotFound, 0);
  if (before == nil || !CopySelectedRange(element, &selection) ||
      selection.location == kCFNotFound || selection.location < 0 || selection.length < 0 ||
      selection.location + selection.length > (CFIndex)before.length) {
    return NullValue(env);
  }

  AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute, (__bridge CFStringRef)text);
  NSString* after = CopyStringAttribute(element, kAXValueAttribute);

  napi_value result;
  napi_create_object(env, &result);
  napi_set_named_property(env, result, "before", StringValue(env, before.UTF8String));
  napi_set_named_property(env, result, "after", OptionalStringValue(env, after));
  napi_value location;
  napi_value length;
  napi_create_int64(env, selection.location, &location);
  napi_create_int64(env, selection.length, &length);
  napi_set_named_property(env, result, "selectionLocation", location);
  napi_set_named_property(env, result, "selectionLength", length);
  return result;
}

/**
 * Reports whether the captured control still has focus within its application: true, false, or
 * null when the application cannot say (no Accessibility, a lookup failure, or a released handle).
 */
napi_value IsElementFocused(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int32_t processId = 0;
  uint32_t elementId = 0;
  if (argc != 2 || !ReadInt32Argument(env, argv[0], &processId) || processId <= 0 ||
      !ReadUint32Argument(env, argv[1], &elementId) || !AXIsProcessTrusted()) {
    return NullValue(env);
  }
  auto found = gElements.find(elementId);
  if (found == gElements.end()) return NullValue(env);

  AXUIElementRef application = AXUIElementCreateApplication(processId);
  if (application == nullptr) return NullValue(env);
  AXUIElementSetMessagingTimeout(application, kMessagingTimeoutSeconds);
  CFTypeRef focused = nullptr;
  const AXError error =
      AXUIElementCopyAttributeValue(application, kAXFocusedUIElementAttribute, &focused);
  CFRelease(application);
  // No focused element at all means the person clicked somewhere that takes no focus, which is
  // still "not the captured control".
  if (error == kAXErrorNoValue) return BooleanValue(env, false);
  if (error != kAXErrorSuccess || focused == nullptr) return NullValue(env);
  const bool same = CFGetTypeID(focused) == AXUIElementGetTypeID() && CFEqual(focused, found->second);
  CFRelease(focused);
  return BooleanValue(env, same);
}

/** Role of the control that has focus in the application now, or null. Diagnostics only. */
napi_value GetFocusedRole(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int32_t processId = 0;
  if (argc != 1 || !ReadInt32Argument(env, argv[0], &processId) || processId <= 0 ||
      !AXIsProcessTrusted()) {
    return NullValue(env);
  }
  AXUIElementRef application = AXUIElementCreateApplication(processId);
  if (application == nullptr) return NullValue(env);
  AXUIElementSetMessagingTimeout(application, kMessagingTimeoutSeconds);
  CFTypeRef focused = nullptr;
  const AXError error =
      AXUIElementCopyAttributeValue(application, kAXFocusedUIElementAttribute, &focused);
  CFRelease(application);
  if (error == kAXErrorNoValue) return StringValue(env, "none");
  if (error != kAXErrorSuccess || focused == nullptr) return NullValue(env);
  NSString* role = nil;
  if (CFGetTypeID(focused) == AXUIElementGetTypeID()) {
    AXUIElementSetMessagingTimeout(static_cast<AXUIElementRef>(focused), kMessagingTimeoutSeconds);
    role = CopyStringAttribute(static_cast<AXUIElementRef>(focused), kAXRoleAttribute);
  }
  CFRelease(focused);
  return OptionalStringValue(env, role);
}

/**
 * Asks the captured control's application to give it keyboard focus again, so a paste lands in it.
 * Returns whether the request was accepted; the caller confirms with IsElementFocused.
 */
napi_value FocusElement(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  uint32_t elementId = 0;
  if (argc != 1 || !ReadUint32Argument(env, argv[0], &elementId) || !AXIsProcessTrusted()) {
    return BooleanValue(env, false);
  }
  auto found = gElements.find(elementId);
  if (found == gElements.end()) return BooleanValue(env, false);
  const AXError error =
      AXUIElementSetAttributeValue(found->second, kAXFocusedAttribute, kCFBooleanTrue);
  return BooleanValue(env, error == kAXErrorSuccess);
}

napi_value ReleaseElement(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  uint32_t elementId = 0;
  if (argc == 1 && ReadUint32Argument(env, argv[0], &elementId)) ReleaseElementId(elementId);
  napi_value undefinedValue;
  napi_get_undefined(env, &undefinedValue);
  return undefinedValue;
}

/**
 * Asks Launch Services to bring the application forward. Plain NSRunningApplication activation can
 * be refused for a background caller under cooperative activation; opening the running app's
 * bundle is the user-initiated path the system honors.
 */
napi_value ActivateProcess(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int32_t processId = 0;
  bool requested = false;
  if (argc == 1 && ReadInt32Argument(env, argv[0], &processId) && processId > 0) {
    NSRunningApplication* application =
        [NSRunningApplication runningApplicationWithProcessIdentifier:processId];
    NSURL* bundleURL = application.bundleURL;
    if (application != nil && !application.terminated && bundleURL != nil) {
      NSWorkspaceOpenConfiguration* configuration = [NSWorkspaceOpenConfiguration configuration];
      configuration.activates = YES;
      configuration.addsToRecentItems = NO;
      [NSWorkspace.sharedWorkspace openApplicationAtURL:bundleURL
                                          configuration:configuration
                                      completionHandler:nil];
      requested = true;
    }
  }
  napi_value value;
  napi_get_boolean(env, requested, &value);
  return value;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
      {"getFrontmostProcessId", nullptr, GetFrontmostProcessId, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"captureFocusedTarget", nullptr, CaptureFocusedTarget, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"prepareFocusReporting", nullptr, PrepareFocusReporting, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"getFocusedRole", nullptr, GetFocusedRole, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"focusElement", nullptr, FocusElement, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"isElementFocused", nullptr, IsElementFocused, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"insertIntoElement", nullptr, InsertIntoElement, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"releaseElement", nullptr, ReleaseElement, nullptr, nullptr, nullptr, napi_default,
       nullptr},
      {"activateProcess", nullptr, ActivateProcess, nullptr, nullptr, nullptr, napi_default,
       nullptr}};
  napi_define_properties(env, exports, sizeof(descriptors) / sizeof(descriptors[0]), descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
