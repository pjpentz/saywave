// Native microphone capture for Saywave on macOS.
//
// One Voice Processing IO unit on the system default devices, created once and kept
// initialized so a recording start is a device start rather than a device build.
// Audio reaches JavaScript as PCM16 mono through one thread-safe function whose
// FIFO order also carries device events and the end-of-stream marker, so a stop
// resolves only after the last audio buffer has been delivered.
//
// Deliberately never sets kAudioOutputUnitProperty_CurrentDevice: pinning devices
// on this unit is what makes macOS assemble a temporary aggregate device per start.

#include <node_api.h>

#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

namespace {

constexpr UInt32 kInputBus = 1;
constexpr UInt32 kOutputBus = 0;
constexpr Float64 kPreferredSampleRate = 16000.0;
constexpr UInt32 kMinimumRenderFrames = 4096;
constexpr int kRenderFailuresBeforeLoss = 8;

enum MessageType : int { kAudio = 0, kInputLost = 1, kDefaultInputChanged = 2, kDrained = 3 };

// Every message carries the generation of the start that produced it, so audio
// or a drained marker still queued from an abandoned take can be told apart from
// the take that follows it.
struct Message {
  MessageType type;
  uint32_t generation;
  std::vector<int16_t> samples;
};

struct CaptureState {
  AudioUnit unit = nullptr;
  bool initialized = false;
  bool running = false;
  // One prepare or start may be in flight; overlapping work would race on the unit.
  bool workPending = false;
  bool floatInput = false;
  Float64 sampleRate = 0;
  std::vector<uint8_t> renderBuffer;
  std::atomic<bool> deliver{false};
  std::atomic<bool> lossReported{false};
  std::atomic<uint32_t> generation{0};
  int renderFailures = 0;
  AudioDeviceID startDevice = kAudioObjectUnknown;
  napi_threadsafe_function tsfn = nullptr;
  napi_ref onAudio = nullptr;
  napi_ref onEvent = nullptr;
  dispatch_queue_t listenerQueue = nullptr;
  AudioObjectPropertyListenerBlock defaultInputListener = nil;
  AudioObjectPropertyListenerBlock deviceListListener = nil;
  AudioObjectPropertyListenerBlock deviceAliveListener = nil;
};

CaptureState* g_state = nullptr;

CaptureState* State() {
  if (g_state == nullptr) g_state = new CaptureState();
  return g_state;
}

void Post(CaptureState* state, Message* message, napi_threadsafe_function_call_mode mode) {
  if (state->tsfn == nullptr ||
      napi_call_threadsafe_function(state->tsfn, message, mode) != napi_ok) {
    delete message;
  }
}

void PostEvent(CaptureState* state, MessageType type) {
  Post(state, new Message{type, state->generation.load(std::memory_order_acquire), {}},
       napi_tsfn_nonblocking);
}

void ReportInputLoss(CaptureState* state) {
  bool expected = false;
  if (state->lossReported.compare_exchange_strong(expected, true)) PostEvent(state, kInputLost);
}

// Runs on CoreAudio's IO thread. Copies out one buffer and hands it to the JS thread.
OSStatus InputCallback(void* inRefCon, AudioUnitRenderActionFlags* ioActionFlags,
                       const AudioTimeStamp* inTimeStamp, UInt32 inBusNumber,
                       UInt32 inNumberFrames, AudioBufferList*) {
  auto* state = static_cast<CaptureState*>(inRefCon);
  if (!state->deliver.load(std::memory_order_acquire)) return noErr;
  const UInt32 bytesPerFrame = state->floatInput ? sizeof(float) : sizeof(int16_t);
  const UInt32 bytesNeeded = inNumberFrames * bytesPerFrame;
  if (bytesNeeded > state->renderBuffer.size()) return noErr;

  AudioBufferList list;
  list.mNumberBuffers = 1;
  list.mBuffers[0].mNumberChannels = 1;
  list.mBuffers[0].mDataByteSize = bytesNeeded;
  list.mBuffers[0].mData = state->renderBuffer.data();
  const OSStatus status = AudioUnitRender(state->unit, ioActionFlags, inTimeStamp, inBusNumber,
                                          inNumberFrames, &list);
  if (status != noErr) {
    if (++state->renderFailures >= kRenderFailuresBeforeLoss) ReportInputLoss(state);
    return status;
  }
  state->renderFailures = 0;

  auto* message = new Message{kAudio, state->generation.load(std::memory_order_acquire),
                              std::vector<int16_t>(inNumberFrames)};
  if (state->floatInput) {
    const float* input = static_cast<const float*>(list.mBuffers[0].mData);
    for (UInt32 frame = 0; frame < inNumberFrames; ++frame) {
      const float clamped = std::max(-1.0f, std::min(1.0f, input[frame]));
      message->samples[frame] = static_cast<int16_t>(std::lrintf(clamped * 32767.0f));
    }
  } else {
    memcpy(message->samples.data(), list.mBuffers[0].mData, inNumberFrames * sizeof(int16_t));
  }
  Post(state, message, napi_tsfn_nonblocking);
  return noErr;
}

// The unit's output side must stay enabled for echo cancellation; it plays silence.
OSStatus SilenceCallback(void*, AudioUnitRenderActionFlags* ioActionFlags, const AudioTimeStamp*,
                         UInt32, UInt32, AudioBufferList* ioData) {
  if (ioData != nullptr) {
    for (UInt32 index = 0; index < ioData->mNumberBuffers; ++index) {
      if (ioData->mBuffers[index].mData != nullptr) {
        memset(ioData->mBuffers[index].mData, 0, ioData->mBuffers[index].mDataByteSize);
      }
    }
  }
  if (ioActionFlags != nullptr) *ioActionFlags |= kAudioUnitRenderAction_OutputIsSilence;
  return noErr;
}

// Delivered on the JS thread in the order the audio thread and listeners posted.
void CallIntoJavaScript(napi_env env, napi_value, void* context, void* data) {
  auto* message = static_cast<Message*>(data);
  auto* state = static_cast<CaptureState*>(context);
  if (env == nullptr || state == nullptr ||
      message->generation != state->generation.load(std::memory_order_acquire)) {
    // A later start superseded this message; it must not reach the new take.
    delete message;
    return;
  }
  napi_value global;
  napi_get_global(env, &global);
  napi_value callback = nullptr;
  napi_value argument = nullptr;
  napi_value generation;
  napi_create_uint32(env, message->generation, &generation);
  if (message->type == kAudio) {
    if (state->onAudio != nullptr) napi_get_reference_value(env, state->onAudio, &callback);
    void* bytes = nullptr;
    const size_t length = message->samples.size() * sizeof(int16_t);
    if (napi_create_buffer(env, length, &bytes, &argument) == napi_ok && bytes != nullptr) {
      memcpy(bytes, message->samples.data(), length);
    } else {
      callback = nullptr;
    }
  } else {
    if (state->onEvent != nullptr) napi_get_reference_value(env, state->onEvent, &callback);
    const char* name = message->type == kInputLost           ? "input-lost"
                       : message->type == kDefaultInputChanged ? "default-input-changed"
                                                               : "drained";
    napi_create_string_utf8(env, name, NAPI_AUTO_LENGTH, &argument);
  }
  delete message;
  if (callback == nullptr || argument == nullptr) return;
  napi_value arguments[2] = {argument, generation};
  napi_value result;
  napi_call_function(env, global, callback, 2, arguments, &result);
}

AudioDeviceID DefaultInputDevice() {
  AudioObjectPropertyAddress address = {kAudioHardwarePropertyDefaultInputDevice,
                                        kAudioObjectPropertyScopeGlobal,
                                        kAudioObjectPropertyElementMain};
  AudioDeviceID device = kAudioObjectUnknown;
  UInt32 size = sizeof(device);
  if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &address, 0, nullptr, &size,
                                 &device) != noErr) {
    return kAudioObjectUnknown;
  }
  return device;
}

bool DevicePresent(AudioDeviceID device) {
  if (device == kAudioObjectUnknown) return false;
  AudioObjectPropertyAddress address = {kAudioHardwarePropertyDevices,
                                        kAudioObjectPropertyScopeGlobal,
                                        kAudioObjectPropertyElementMain};
  UInt32 size = 0;
  if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &address, 0, nullptr, &size) !=
      noErr) {
    return false;
  }
  std::vector<AudioDeviceID> devices(size / sizeof(AudioDeviceID));
  if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &address, 0, nullptr, &size,
                                 devices.data()) != noErr) {
    return false;
  }
  return std::find(devices.begin(), devices.end(), device) != devices.end();
}

bool DeviceAlive(AudioDeviceID device) {
  AudioObjectPropertyAddress address = {kAudioDevicePropertyDeviceIsAlive,
                                        kAudioObjectPropertyScopeGlobal,
                                        kAudioObjectPropertyElementMain};
  UInt32 alive = 0;
  UInt32 size = sizeof(alive);
  if (AudioObjectGetPropertyData(device, &address, 0, nullptr, &size, &alive) != noErr) {
    return false;
  }
  return alive != 0;
}

Float64 DeviceNominalSampleRate(AudioDeviceID device) {
  AudioObjectPropertyAddress address = {kAudioDevicePropertyNominalSampleRate,
                                        kAudioObjectPropertyScopeGlobal,
                                        kAudioObjectPropertyElementMain};
  Float64 rate = 0;
  UInt32 size = sizeof(rate);
  if (device == kAudioObjectUnknown ||
      AudioObjectGetPropertyData(device, &address, 0, nullptr, &size, &rate) != noErr ||
      rate <= 0) {
    return 48000.0;
  }
  return rate;
}

AudioStreamBasicDescription MonoFormat(Float64 sampleRate, bool isFloat) {
  AudioStreamBasicDescription format = {};
  format.mSampleRate = sampleRate;
  format.mFormatID = kAudioFormatLinearPCM;
  format.mFormatFlags = isFloat ? kAudioFormatFlagsNativeFloatPacked
                                : (kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked);
  format.mChannelsPerFrame = 1;
  format.mBitsPerChannel = isFloat ? 32 : 16;
  format.mBytesPerFrame = format.mBitsPerChannel / 8;
  format.mFramesPerPacket = 1;
  format.mBytesPerPacket = format.mBytesPerFrame;
  return format;
}

void ReleaseUnit(CaptureState* state) {
  if (state->unit == nullptr) return;
  if (state->initialized) AudioUnitUninitialize(state->unit);
  AudioComponentInstanceDispose(state->unit);
  state->unit = nullptr;
  state->initialized = false;
}

OSStatus InitializeWithFormat(CaptureState* state, const AudioStreamBasicDescription& format) {
  // The voice unit wants one client rate on both of its busses.
  OSStatus status = AudioUnitSetProperty(state->unit, kAudioUnitProperty_StreamFormat,
                                         kAudioUnitScope_Output, kInputBus, &format,
                                         sizeof(format));
  if (status != noErr) return status;
  status = AudioUnitSetProperty(state->unit, kAudioUnitProperty_StreamFormat,
                                kAudioUnitScope_Input, kOutputBus, &format, sizeof(format));
  if (status != noErr) return status;
  status = AudioUnitInitialize(state->unit);
  if (status != noErr) return status;
  state->initialized = true;
  state->floatInput = (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0;
  state->sampleRate = format.mSampleRate;
  return noErr;
}

// Builds and initializes the unit. Safe off the main thread; touches no callbacks.
OSStatus PrepareUnit(CaptureState* state) {
  if (state->initialized) return noErr;
  ReleaseUnit(state);

  AudioComponentDescription description = {kAudioUnitType_Output,
                                           kAudioUnitSubType_VoiceProcessingIO,
                                           kAudioUnitManufacturer_Apple, 0, 0};
  AudioComponent component = AudioComponentFindNext(nullptr, &description);
  if (component == nullptr) return kAudioUnitErr_InvalidElement;
  OSStatus status = AudioComponentInstanceNew(component, &state->unit);
  if (status != noErr) return status;

  UInt32 enabled = 1;
  status = AudioUnitSetProperty(state->unit, kAudioOutputUnitProperty_EnableIO,
                                kAudioUnitScope_Input, kInputBus, &enabled, sizeof(enabled));
  if (status != noErr) return status;
  status = AudioUnitSetProperty(state->unit, kAudioOutputUnitProperty_EnableIO,
                                kAudioUnitScope_Output, kOutputBus, &enabled, sizeof(enabled));
  if (status != noErr) return status;

  // Mirrors today's autoGainControl capture constraint; a refusal is not fatal.
  UInt32 gainControl = 1;
  AudioUnitSetProperty(state->unit, kAUVoiceIOProperty_VoiceProcessingEnableAGC,
                       kAudioUnitScope_Global, kInputBus, &gainControl, sizeof(gainControl));

  AURenderCallbackStruct input = {InputCallback, state};
  status = AudioUnitSetProperty(state->unit, kAudioOutputUnitProperty_SetInputCallback,
                                kAudioUnitScope_Global, kInputBus, &input, sizeof(input));
  if (status != noErr) return status;
  AURenderCallbackStruct output = {SilenceCallback, state};
  status = AudioUnitSetProperty(state->unit, kAudioUnitProperty_SetRenderCallback,
                                kAudioUnitScope_Input, kOutputBus, &output, sizeof(output));
  if (status != noErr) return status;

  // 16 kHz mono PCM16 is what transcription consumes. Fall back to float, then to the
  // device rate; the main process normalizes whatever rate the unit accepted.
  const AudioStreamBasicDescription candidates[] = {
      MonoFormat(kPreferredSampleRate, false), MonoFormat(kPreferredSampleRate, true),
      MonoFormat(DeviceNominalSampleRate(DefaultInputDevice()), true)};
  status = kAudioUnitErr_FormatNotSupported;
  for (const auto& candidate : candidates) {
    status = InitializeWithFormat(state, candidate);
    if (status == noErr) break;
  }
  if (status != noErr) {
    ReleaseUnit(state);
    return status;
  }

  UInt32 maximumFrames = 0;
  UInt32 size = sizeof(maximumFrames);
  AudioUnitGetProperty(state->unit, kAudioUnitProperty_MaximumFramesPerSlice,
                       kAudioUnitScope_Global, 0, &maximumFrames, &size);
  state->renderBuffer.assign(std::max(maximumFrames, kMinimumRenderFrames) * sizeof(float), 0);
  return noErr;
}

void RemoveListeners(CaptureState* state) {
  AudioObjectPropertyAddress defaultInput = {kAudioHardwarePropertyDefaultInputDevice,
                                             kAudioObjectPropertyScopeGlobal,
                                             kAudioObjectPropertyElementMain};
  AudioObjectPropertyAddress deviceList = {kAudioHardwarePropertyDevices,
                                           kAudioObjectPropertyScopeGlobal,
                                           kAudioObjectPropertyElementMain};
  AudioObjectPropertyAddress alive = {kAudioDevicePropertyDeviceIsAlive,
                                      kAudioObjectPropertyScopeGlobal,
                                      kAudioObjectPropertyElementMain};
  if (state->defaultInputListener != nil) {
    AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject, &defaultInput,
                                           state->listenerQueue, state->defaultInputListener);
    state->defaultInputListener = nil;
  }
  if (state->deviceListListener != nil) {
    AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject, &deviceList,
                                           state->listenerQueue, state->deviceListListener);
    state->deviceListListener = nil;
  }
  if (state->deviceAliveListener != nil && state->startDevice != kAudioObjectUnknown) {
    AudioObjectRemovePropertyListenerBlock(state->startDevice, &alive, state->listenerQueue,
                                           state->deviceAliveListener);
    state->deviceAliveListener = nil;
  }
}

// Loss means the device the recording started on is gone, not that another one
// became the default: plugging a microphone in must not end a dictation.
void InstallListeners(CaptureState* state) {
  if (state->listenerQueue == nullptr) {
    state->listenerQueue =
        dispatch_queue_create("com.pjpentz.saywave.microphone-capture", DISPATCH_QUEUE_SERIAL);
  }
  const AudioDeviceID startDevice = state->startDevice;
  state->defaultInputListener = ^(UInt32, const AudioObjectPropertyAddress*) {
    if (!state->running) return;
    if (!DevicePresent(startDevice) || !DeviceAlive(startDevice)) {
      ReportInputLoss(state);
    } else {
      PostEvent(state, kDefaultInputChanged);
    }
  };
  state->deviceListListener = ^(UInt32, const AudioObjectPropertyAddress*) {
    if (state->running && !DevicePresent(startDevice)) ReportInputLoss(state);
  };
  state->deviceAliveListener = ^(UInt32, const AudioObjectPropertyAddress*) {
    if (state->running && !DeviceAlive(startDevice)) ReportInputLoss(state);
  };
  AudioObjectPropertyAddress defaultInput = {kAudioHardwarePropertyDefaultInputDevice,
                                             kAudioObjectPropertyScopeGlobal,
                                             kAudioObjectPropertyElementMain};
  AudioObjectPropertyAddress deviceList = {kAudioHardwarePropertyDevices,
                                           kAudioObjectPropertyScopeGlobal,
                                           kAudioObjectPropertyElementMain};
  AudioObjectPropertyAddress alive = {kAudioDevicePropertyDeviceIsAlive,
                                      kAudioObjectPropertyScopeGlobal,
                                      kAudioObjectPropertyElementMain};
  AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject, &defaultInput,
                                      state->listenerQueue, state->defaultInputListener);
  AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject, &deviceList,
                                      state->listenerQueue, state->deviceListListener);
  if (startDevice != kAudioObjectUnknown) {
    AudioObjectAddPropertyListenerBlock(startDevice, &alive, state->listenerQueue,
                                        state->deviceAliveListener);
  }
}

void ReleaseCallbackReferences(napi_env env, CaptureState* state) {
  if (state->onAudio != nullptr) napi_delete_reference(env, state->onAudio);
  if (state->onEvent != nullptr) napi_delete_reference(env, state->onEvent);
  state->onAudio = nullptr;
  state->onEvent = nullptr;
}

napi_value NumberValue(napi_env env, double value) {
  napi_value result;
  napi_create_double(env, value, &result);
  return result;
}

napi_value UndefinedValue(napi_env env) {
  napi_value result;
  napi_get_undefined(env, &result);
  return result;
}

// Reads only the display name of the current system default. This does not
// create, initialize, or start the capture unit.
napi_value GetDefaultInputName(napi_env env, napi_callback_info) {
  napi_value result;
  napi_get_null(env, &result);
  const AudioDeviceID device = DefaultInputDevice();
  if (device == kAudioObjectUnknown) return result;

  AudioObjectPropertyAddress address = {kAudioObjectPropertyName,
                                        kAudioObjectPropertyScopeGlobal,
                                        kAudioObjectPropertyElementMain};
  CFStringRef name = nullptr;
  UInt32 size = sizeof(name);
  if (AudioObjectGetPropertyData(device, &address, 0, nullptr, &size, &name) != noErr ||
      name == nullptr) {
    return result;
  }
  NSString* displayName = CFBridgingRelease(name);
  const char* utf8 = displayName.UTF8String;
  if (utf8 != nullptr) napi_create_string_utf8(env, utf8, NAPI_AUTO_LENGTH, &result);
  return result;
}

bool EnsureThreadsafeFunction(napi_env env, CaptureState* state) {
  if (state->tsfn != nullptr) return true;
  napi_value name;
  napi_create_string_utf8(env, "SaywaveMicrophoneCapture", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, nullptr, nullptr, name, 0, 1, nullptr, nullptr, state,
                                      CallIntoJavaScript, &state->tsfn) != napi_ok) {
    state->tsfn = nullptr;
    return false;
  }
  // Delivery must never keep the process alive on its own.
  napi_unref_threadsafe_function(env, state->tsfn);
  return true;
}

struct AsyncWork {
  napi_async_work work = nullptr;
  napi_ref callback = nullptr;
  OSStatus status = noErr;
  bool startAfterPrepare = false;
};

void ExecuteWork(napi_env, void* data) {
  auto* work = static_cast<AsyncWork*>(data);
  CaptureState* state = State();
  work->status = PrepareUnit(state);
  if (work->status != noErr || !work->startAfterPrepare) return;
  state->renderFailures = 0;
  state->lossReported.store(false);
  state->deliver.store(true, std::memory_order_release);
  work->status = AudioOutputUnitStart(state->unit);
  if (work->status != noErr) state->deliver.store(false, std::memory_order_release);
}

void CompleteWork(napi_env env, napi_status, void* data) {
  auto* work = static_cast<AsyncWork*>(data);
  CaptureState* state = State();
  if (work->startAfterPrepare && work->status == noErr) {
    state->running = true;
    state->startDevice = DefaultInputDevice();
    InstallListeners(state);
  }
  // Cleared before the callback runs: the queued JavaScript operation that
  // follows this completion may be dispatched from the callback's own turn.
  state->workPending = false;
  napi_value callback;
  napi_get_reference_value(env, work->callback, &callback);
  napi_value global;
  napi_get_global(env, &global);
  napi_value arguments[2] = {NumberValue(env, work->status), NumberValue(env, state->sampleRate)};
  napi_value result;
  napi_call_function(env, global, callback, 2, arguments, &result);
  napi_delete_reference(env, work->callback);
  napi_delete_async_work(env, work->work);
  delete work;
}

// prepare(callback(status))  /  start(onAudio, onEvent, callback(status, sampleRate))
napi_value QueueUnitWork(napi_env env, napi_callback_info info, bool start) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  const size_t expected = start ? 3 : 1;
  if (argc < expected) {
    napi_throw_error(env, nullptr, "Missing callback");
    return UndefinedValue(env);
  }
  CaptureState* state = State();
  if (state->workPending) {
    napi_throw_error(env, nullptr, "Capture unit work is already pending");
    return UndefinedValue(env);
  }
  if (start) {
    if (state->running) {
      napi_throw_error(env, nullptr, "Capture is already running");
      return UndefinedValue(env);
    }
    if (!EnsureThreadsafeFunction(env, state)) {
      napi_throw_error(env, nullptr, "Capture delivery could not be created");
      return UndefinedValue(env);
    }
    ReleaseCallbackReferences(env, state);
    napi_create_reference(env, argv[0], 1, &state->onAudio);
    napi_create_reference(env, argv[1], 1, &state->onEvent);
  }
  auto* work = new AsyncWork();
  work->startAfterPrepare = start;
  state->workPending = true;
  uint32_t generation = state->generation.load(std::memory_order_acquire);
  if (start) generation = state->generation.fetch_add(1, std::memory_order_acq_rel) + 1;
  napi_create_reference(env, argv[expected - 1], 1, &work->callback);
  napi_value name;
  napi_create_string_utf8(env, start ? "SaywaveCaptureStart" : "SaywaveCapturePrepare",
                          NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, ExecuteWork, CompleteWork, work, &work->work);
  napi_queue_async_work(env, work->work);
  // A start returns the generation its audio and events will carry.
  return start ? NumberValue(env, generation) : UndefinedValue(env);
}

napi_value Prepare(napi_env env, napi_callback_info info) {
  return QueueUnitWork(env, info, false);
}

napi_value Start(napi_env env, napi_callback_info info) {
  return QueueUnitWork(env, info, true);
}

// Synchronous: AudioOutputUnitStop returns only after the IO cycle in flight has
// finished, so the drained marker posted afterwards is the last message.
napi_value Stop(napi_env env, napi_callback_info) {
  CaptureState* state = State();
  if (!state->running) return NumberValue(env, noErr);
  state->deliver.store(false, std::memory_order_release);
  const OSStatus status = AudioOutputUnitStop(state->unit);
  state->running = false;
  RemoveListeners(state);
  Post(state, new Message{kDrained, state->generation.load(std::memory_order_acquire), {}},
       napi_tsfn_blocking);
  return NumberValue(env, status);
}

napi_value Dispose(napi_env env, napi_callback_info) {
  CaptureState* state = State();
  if (state->workPending) {
    napi_throw_error(env, nullptr, "Capture unit work is still pending");
    return UndefinedValue(env);
  }
  if (state->running) {
    state->deliver.store(false, std::memory_order_release);
    AudioOutputUnitStop(state->unit);
    state->running = false;
    RemoveListeners(state);
  }
  ReleaseUnit(state);
  if (state->tsfn != nullptr) {
    napi_release_threadsafe_function(state->tsfn, napi_tsfn_abort);
    state->tsfn = nullptr;
  }
  ReleaseCallbackReferences(env, state);
  return UndefinedValue(env);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
      {"getDefaultInputName", nullptr, GetDefaultInputName, nullptr, nullptr, nullptr,
       napi_default, nullptr},
      {"prepare", nullptr, Prepare, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"start", nullptr, Start, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"stop", nullptr, Stop, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"dispose", nullptr, Dispose, nullptr, nullptr, nullptr, napi_default, nullptr}};
  napi_define_properties(env, exports, 5, descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
