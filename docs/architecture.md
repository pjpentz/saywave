# Architecture

Saywave is an Electron desktop dictation application. The main process owns desktop capabilities
and durable state; the renderer presents narrowly exposed capabilities through the preload bridge.

## 1. Product workflows and destination routing

Dictation begins from another application and preserves that application's focus. When a recording
finishes, the user explicitly chooses **Insert** for immediate external insertion or **Review** for
editing, copying, and later insertion. Accessibility permission is required for the supported
first-run setup and everyday Stop & Insert experience. Native insertion uses
Accessibility-controlled automation; Review and Copy do not themselves perform that automation.
History makes the fast Insert path recoverable by retaining completed work locally.

The action vocabulary is dictation and recording: Toggle starts recording, while Stop & Insert,
Stop & Review, and Cancel apply only to an active session. The main process captures the application
context at session start and routes insertion through a narrow external-insert adapter.

Stop & Insert follows the text box the person dictated for. A second native helper
(`native/macos/InsertTargetHelpers.mm`) records the frontmost app and, through Accessibility, its
focused control. At recording start it asks the frontmost app to enable its accessibility support,
because Chromium and Electron apps report focus only after that. When the transcript is ready,
Saywave pastes in place if that control still has focus. If the person has moved on and the control
is a standard native text field, it writes at the caret in the background and confirms the write by
reading the field back. Browser, Electron, and password fields are never written this way. In every
other case Saywave holds the text, shows a small **Ready for** notice, and pastes when the person
returns, falling back to the clipboard. Accessibility calls have short timeouts and a bounded parent
walk, and Saywave retains only a few element references. Focus facts are used only to deliver an
Insert the person already chose; they never choose between Insert and Review.

## 2. Process and security boundaries

`WindowManager` owns window lifecycle. Native APIs, filesystem access, Keychain access, clipboard
reads, clipboard preservation/restoration, paste automation, model management, and provider calls
stay in the main process. The renderer may write user-visible text to the clipboard only for an
explicit user **Copy** action; it never reads the clipboard. Renderer windows are sandboxed, use
context isolation, and disable Node integration. The preload bridge offers narrow, typed
request/response capabilities and finite events; IPC handlers authorize their senders and return
structured, sanitized errors.

On macOS, dictation audio is captured in the main process by a narrow native module that owns one
Apple Voice Processing IO unit on the system default devices, built at launch and started per
session. Running that unit inside Saywave's own process is what lets Control Center offer its native
Mic Modes (Voice Isolation) for the app. Chromium keeps its default audio-service sandbox. The
overlay renderer never opens the microphone; it receives only bounded level features for its
visualizer. The one renderer that still calls `getUserMedia` is the Getting Started microphone
meter: it is a level check, not a recording, its plain Chromium path is already fast, and keeping it
there avoids a capture-service seam for a screen that never produces audio.

Secrets are stored in the macOS Keychain. Renderer surfaces use non-secret credential metadata and
never read stored API keys or raw native capabilities. Navigation is constrained, logs are redacted,
and model identifiers, paths, and downloads are validated before use. Startup failures use finite,
sanitized user-facing messages rather than raw upstream errors.

Before any persistence service is constructed, a normal launch resolves the fixed Saywave profile;
development uses its separate Saywave development profile. The first public release does not inspect
or migrate prior-name profiles, standalone model directories, or Keychain services because no
external-user compatibility boundary predates it. Future identity or storage changes must add a
tested migration before they ship to users.

## 3. Recording lifecycle and action contract

The main-owned session service models `idle → starting → recording → processing → finalizing`, with
a finite message state for recoverable failures. Each session has an opaque ID, captures its start
context once, freezes one stop action, and rejects a second start until it completes or is cancelled.
Main captures the audio itself through one capture service behind a narrow microphone port: the
native Voice Processing unit on real launches, a fake port replaying the verified fixture WAV on
fixture-audio launches. Because starting the device is the slowest start stage, main starts it the
moment a session is created, in parallel with the foreground-app lookup and overlay presentation,
and cancels it if the session is cancelled or refused before it goes live. The overlay renderer
never opens the microphone for dictation; it receives the live instant, bounded level features, and
the session transitions. Audio enters processing only after the device has drained and the release
is recorded on the session.

Only Start is globally registered while idle. Stop & Insert, Stop & Review, and Cancel are registered
only for the active recording session. Start timing telemetry contains stage durations only; it
excludes dictated content, application names, and device names. If microphone capture is lost, the
recording is retained and the user is routed to Review rather than losing work.

## 4. Overlay window, placement, and native helper

The recording overlay is a dedicated, persistent, non-activating, always-on-top window with
main-owned lifecycle and finite UI states. It is bounded to supported pill layouts, remains
click-through except over interactive content, and uses a focused-display placement policy. Placement
uses a relative work-area anchor, clamps a dragged pill to usable display bounds, and freezes the
timer when the session transitions out of recording. It targets the display containing the focused
window, with the cursor display as the fallback.

The macOS native helper is deliberately narrow: it supplies frontmost _window bounds_, pointer state,
and native frame movement for placement and click-through behavior. It does not inspect focused
controls; that belongs to the insert-target helper described in section 1. Its editable source is
`native/macos/OverlayNativeHelpers.mm`; the packaged module is loaded from verified resource paths.
Visualizers are renderer-only presentation over bounded audio features. They do not create audio
capture, native access, or another process boundary. Recording cues (start, stop, cancel; none for
errors) are short sine tones the overlay generates with Web Audio in response to the session events
it already receives, so no audio assets ship. A **Play sounds** setting, on by default, silences
them, and fixture-audio launches run with it off on their temporary profile.

## 5. Provider routing and model jobs

Local Whisper with no transform is the zero-cloud workflow. OpenAI transcription and transforms are
optional, explicit choices; cloud failure never silently falls back to a local provider. Local
Whisper models are user-managed, validated artifacts. Installation verifies downloads and publishes
models atomically to a writable profile location.

Model installation jobs are main-owned and can continue while an onboarding or Settings window is
closed. Main-owned readiness reports a model as usable only when it is verified and installed, along
with finite job states and failure families. Optional transforms follow the same main-owned provider
and secret boundaries;
they do not require bundled or automatically downloaded large model weights.

## 6. Onboarding and Settings readiness

First run is a six-screen progressive-disclosure flow: introduction, speech-to-text choice, selected
provider or local-model setup, microphone, text insertion, and Try it. Each screen has one job,
uses opinionated defaults, supports keyboard operation, and reports honest recovery states. Only
semantic onboarding facts are persisted; main-owned live probes determine provider, model, permission,
and hotkey readiness during the first-run flow. A completed user goes straight to the normal app on
later launches. Settings keeps the individual provider, model, permission, and shortcut controls but
does not reopen onboarding.

Permission prompts occur only after their named user actions. Microphone continuation accepts either
current-session live input or an already-granted microphone permission; the required Accessibility
permission is requested through the explicit system-settings round trip. The Try flow uses the
production hotkey, recording, transcription, Review, and Insert paths with recoverable inline
failures, never a simulated success. Closing onboarding does not cancel model work. Settings uses
the same main-owned boundaries for shortcut mutation, model jobs, credentials, permission probes,
and recovery.

## 7. History persistence

History is local, file-backed persistence. Full entries and small index shards are stored separately,
with an operation journal and atomic writes to recover from interrupted updates without rewriting the
entire list for each Review autosave. The repository can migrate the prior history representation;
the renderer accesses history only through typed main-process capabilities.

## 8. Test architecture, packaging verification, and human checks

Automated tests use deterministic fixtures, temporary profiles and directories, injected native, time,
filesystem, and provider ports, and fake providers. Fixture audio is E2E-only, checksum-verified,
main-controlled, and unavailable in normal or packaged use; it enters the capture service through a
main-process fake microphone port, so the renderer needs no test capability. Tests do not access real profiles,
secrets, clipboard data, microphones, installed model files, Application Support, paid cloud services,
or large model downloads; they use test-owned models where model data is needed.

Packaging is verified as a distinct boundary: tests inspect packaged tray, native-helper, Whisper,
license, and other resource paths rather than assuming a development build proves them. Package
assertions keep renderer-only dependencies out of the main runtime. Human checks cover physical
microphone permission, Accessibility-backed external insertion, and visual behavior that automation
cannot safely authorize.

## 9. Supported platform and development-build limitations

Apple Silicon macOS is the proven platform for local transcription and the native overlay helper.
Other platforms may be useful source targets, but are not documented as equivalently supported
without matching native-module and workflow evidence. Rebuilt unsigned macOS development artifacts
can require renewed Keychain or Accessibility authorization; developers should authorize the exact
rebuilt application and relaunch when necessary.

## 10. Rejected alternatives and distribution boundary

The rejected smart-routing design used Accessibility focus inspection to infer whether to Insert or
Review. Saywave instead keeps completion explicit and preserves the non-activating overlay. Focus
information is read only to deliver an Insert the person chose, and `active-win` is not used.

This is a source-first repository, not a downloadable release. Current packaged artifacts remain
local build and verification outputs pending separate signing and distribution work. They do not
commit the project to Mac App Store distribution, auto-update, telemetry, accounts, billing, or a
hosted backend.

Icons live under `resources/`. `app-icon.png` is the single application icon; Electron Builder
generates platform formats during packaging. The app does not override the macOS Dock icon.
`menu-bar-icon.png` is the separate macOS template image used by `TrayService`.
