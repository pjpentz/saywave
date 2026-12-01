#include <node_api.h>

#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <objc/runtime.h>

#include <cmath>
#include <cstring>

namespace {

NSRect ReturnUnconstrainedFrame(id, SEL, NSRect frame, NSScreen*) { return frame; }

bool EnsureUnconstrainedWindowFrame(NSWindow* window) {
  constexpr const char* kSubclassName = "SaywaveUnconstrainedOverlayWindow";
  Class subclass = objc_getClass(kSubclassName);
  if (subclass == Nil) {
    Class baseClass = object_getClass(window);
    subclass = objc_allocateClassPair(baseClass, kSubclassName, 0);
    if (subclass == Nil) return false;
    SEL selector = @selector(constrainFrameRect:toScreen:);
    Method original = class_getInstanceMethod(baseClass, selector);
    const char* encoding = original == nullptr ? nullptr : method_getTypeEncoding(original);
    if (encoding == nullptr ||
        !class_addMethod(subclass, selector, reinterpret_cast<IMP>(ReturnUnconstrainedFrame),
                         encoding)) {
      objc_disposeClassPair(subclass);
      return false;
    }
    objc_registerClassPair(subclass);
  }
  object_setClass(window, subclass);
  return true;
}

napi_value IsPrimaryMouseButtonPressed(napi_env env, napi_callback_info) {
  napi_value value;
  const bool pressed = ([NSEvent pressedMouseButtons] & 1UL) != 0;
  napi_get_boolean(env, pressed, &value);
  return value;
}

napi_value NullValue(napi_env env) {
  napi_value value;
  napi_get_null(env, &value);
  return value;
}

napi_value GetFrontmostApplicationWindowBounds(napi_env env, napi_callback_info) {
  NSRunningApplication* frontmostApplication = NSWorkspace.sharedWorkspace.frontmostApplication;
  if (frontmostApplication == nil) return NullValue(env);

  const pid_t processIdentifier = frontmostApplication.processIdentifier;
  CFArrayRef windowInfoList = CGWindowListCopyWindowInfo(
      kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
  if (windowInfoList == nullptr) return NullValue(env);

  NSArray<NSDictionary*>* windows = CFBridgingRelease(windowInfoList);
  CGRect focusedBounds = CGRectNull;
  for (NSDictionary* window in windows) {
    NSNumber* ownerPid = window[(__bridge NSString*)kCGWindowOwnerPID];
    NSNumber* layer = window[(__bridge NSString*)kCGWindowLayer];
    if (ownerPid == nil || ownerPid.intValue != processIdentifier || layer == nil ||
        layer.intValue != 0) {
      continue;
    }
    NSDictionary* boundsDictionary = window[(__bridge NSString*)kCGWindowBounds];
    if (boundsDictionary == nil ||
        !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)boundsDictionary,
                                                &focusedBounds)) {
      return NullValue(env);
    }
    break;
  }

  if (CGRectIsNull(focusedBounds) || !std::isfinite(focusedBounds.origin.x) ||
      !std::isfinite(focusedBounds.origin.y) || !std::isfinite(focusedBounds.size.width) ||
      !std::isfinite(focusedBounds.size.height) || focusedBounds.size.width <= 0 ||
      focusedBounds.size.height <= 0) {
    return NullValue(env);
  }

  napi_value result;
  napi_create_object(env, &result);
  const struct {
    const char* name;
    double value;
  } properties[] = {{"x", focusedBounds.origin.x},
                    {"y", focusedBounds.origin.y},
                    {"width", focusedBounds.size.width},
                    {"height", focusedBounds.size.height}};
  for (const auto& property : properties) {
    napi_value value;
    napi_create_double(env, property.value, &value);
    napi_set_named_property(env, result, property.name, value);
  }
  return result;
}

napi_value OffsetWindowFrame(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  bool isBuffer = false;
  if (argc != 3 || napi_is_buffer(env, argv[0], &isBuffer) != napi_ok || !isBuffer) {
    napi_value value;
    napi_get_boolean(env, false, &value);
    return value;
  }

  void* bufferData = nullptr;
  size_t bufferLength = 0;
  double deltaX = 0;
  double deltaY = 0;
  napi_get_buffer_info(env, argv[0], &bufferData, &bufferLength);
  if (bufferLength < sizeof(void*) || napi_get_value_double(env, argv[1], &deltaX) != napi_ok ||
      napi_get_value_double(env, argv[2], &deltaY) != napi_ok) {
    napi_value value;
    napi_get_boolean(env, false, &value);
    return value;
  }

  void* nativeHandle = nullptr;
  memcpy(&nativeHandle, bufferData, sizeof(void*));
  NSView* view = (__bridge NSView*)nativeHandle;
  NSWindow* window = view.window;
  if (window == nil || !EnsureUnconstrainedWindowFrame(window)) {
    napi_value value;
    napi_get_boolean(env, false, &value);
    return value;
  }

  NSRect frame = window.frame;
  frame.origin.x += deltaX;
  // Electron coordinates grow downward; AppKit window coordinates grow upward.
  frame.origin.y -= deltaY;
  [window setFrame:frame display:NO animate:NO];

  napi_value value;
  napi_get_boolean(env, true, &value);
  return value;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
      {"getFrontmostApplicationWindowBounds", nullptr, GetFrontmostApplicationWindowBounds,
       nullptr, nullptr, nullptr, napi_default, nullptr},
      {"isPrimaryMouseButtonPressed", nullptr, IsPrimaryMouseButtonPressed, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"offsetWindowFrame", nullptr, OffsetWindowFrame, nullptr, nullptr, nullptr, napi_default,
       nullptr}};
  napi_define_properties(env, exports, 3, descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
