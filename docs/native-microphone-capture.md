# Design note: native microphone capture on macOS

Saywave records dictation in the main process through a small native module instead of through
Chromium's `getUserMedia`. This note explains why. [Architecture](architecture.md) describes how the
pieces fit together today.

## The problem

macOS offers Mic Modes such as Voice Isolation in Control Center only for apps that have run Apple's
Voice Processing IO audio unit in one of their own processes. Chromium can run that unit, but it pins
specific input and output devices to it. That forces macOS to build a temporary aggregate audio
device for every recording, which took about 1.1 seconds before any audio arrived. Chromium's
sandboxed audio service also could not register the app's Mic Modes, so making Voice Isolation
appear meant running that service unsandboxed.

Comparable dictation apps start capturing in roughly 35–45 ms because they keep the same Apple unit
alive on the system default devices between recordings.

## The approach

- A native N-API module (`native/macos/MicrophoneCapture.mm`) owns one Voice Processing IO unit on
  the default devices. It is built once at launch, off the main thread, and started and stopped per
  recording.
- A main-process `CaptureService` sits behind a narrow microphone port. It writes the same session
  WAV that transcription already consumed, so transcription, History, Review, and Insert did not
  change.
- The overlay renderer never opens the microphone. It receives only bounded level features for the
  visualizer.
- Fixture-audio tests replay a checksum-verified WAV through a fake port on the same service, so
  automated tests exercise the real session path without a microphone.
- Once the native path was proven, the Chromium capture path and its sandbox exception were removed.
  Chromium's audio service runs with its default sandbox.

The unit accepts a 16 kHz mono client format only when that format is set on both of its busses;
with one bus it silently falls back to the device rate.

## Results

| Measurement                       | Before (Chromium) | After (native)                          |
| --------------------------------- | ----------------- | --------------------------------------- |
| Time to first audio on each start | 1.10–1.14 s       | 44–56 ms warm start, audio ~11 ms later |
| One-time setup                    | none              | ~0.85 s at launch, off the main thread  |
| Mic Modes in Control Center       | only unsandboxed  | yes, with the default sandbox           |

Measured on an Apple Silicon Mac with the built-in microphone. The first start after launch takes
about 180 ms.

## Behavior kept intact

The change was guarded by behavior tests for each user-visible guarantee: losing the microphone
mid-dictation routes audio to Review, a denied permission shows the blocked-microphone message, a
missing model never opens the microphone, cancelling during startup releases the device, a second
start is rejected, audio is processed only after the device is released, and recording limits are
unchanged.

The Getting Started microphone meter still uses `getUserMedia`. It is a level check rather than a
recording, and its plain Chromium path is already fast.
