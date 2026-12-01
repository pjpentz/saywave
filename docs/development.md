# Development

Saywave is a source-first macOS project. There is no signed release or consumer installer here: run it
from a checkout on an Apple Silicon Mac. Local transcription depends on the bundled arm64
`whisper-cli`; installing a model does not make that feature available on an Intel Mac.

For product architecture and data handling, see [Architecture](architecture.md) and
[Privacy](privacy.md).

## Finding the code

Start with the module that owns the behavior you want to change:

| Area                                              | Starting points                                                                                                                                                                                                                  |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application startup and service wiring            | `src/main/index.ts`                                                                                                                                                                                                              |
| Recording lifecycle and completion                | `src/main/features/transcription/`, with overlay coordination in `src/main/services/overlay/`                                                                                                                                    |
| Settings schema and defaults                      | `src/main/features/settings/Settings.ts`; persistence, validation, and migrations stay in `SettingsService.ts`                                                                                                                   |
| Built-in transform instructions                   | `src/main/features/settings/DefaultPrompts.ts`; keep IDs and previous-default text stable for existing profiles                                                                                                                  |
| Onboarding                                        | `src/renderer/views/GettingStarted/GettingStartedPage.tsx` owns subscriptions and action sequencing; its sibling `Onboarding*.tsx` files render individual parts, and `onboardingWizard.ts` holds pure flow and snapshot helpers |
| Keyboard shortcuts                                | `src/common/shortcutCapture.ts` captures and labels keys; `shortcutAccelerator.ts` normalizes and validates their syntax; `src/main/services/HotkeyService.ts` owns native registration                                          |
| Communication between UI and desktop capabilities | `src/common/ipcEvents.ts`, `src/preload/`, and each feature's main-process IPC handlers                                                                                                                                          |

Behavior tests live in `tests/`; `scripts/run-node-tests.mjs` lists the unit, integration,
security, and packaging groups. Follow an existing neighboring feature before introducing a new
directory pattern or abstraction.

## Requirements

- Apple Silicon Mac running macOS 12 or later
- Node 22 (`>=22.12 <23`); `.nvmrc` pins it for `nvm use`, `fnm use`, and similar tools
- npm 10 or newer

Check out the repository, then install exactly what the lockfile specifies and start the app:

```bash
git clone https://github.com/pjpentz/saywave.git
cd saywave
node --version
npm --version
npm ci
npm run dev
```

`npm ci` runs the project's normal native-dependency setup. Do not run `electron-rebuild`, a native
helper build, or `make` pre-emptively. If installation reports a native-module error, keep its
output and address that module's documented prerequisite before trying again.

## Development profile and unsigned builds

`npm run dev` uses `~/Library/Application Support/Saywave-Development`, separate from the normal
application profile. Test commands create their own temporary profiles. Do not use either workflow
to inspect, change, or clean up a real user's settings, History, Keychain items, clipboard, or
models.

Development artifacts are unsigned. A rebuild can make macOS regard Saywave as a new application,
which may require granting Accessibility again or reauthorizing a Keychain request. Authorize the
exact rebuilt app and relaunch it; do not weaken macOS security settings. See
[Troubleshooting](troubleshooting.md) for recovery steps.

## Logging

Normal output retains startup, session transitions, recording timing, provider progress, warnings,
and errors. Routine IPC sends, renderer refreshes, and canvas lifecycle messages are omitted.
For additional window, overlay, Settings, History, and model-handler diagnostics, run:

```bash
SAYWAVE_DEBUG_LOGS=1 npm run dev
```

These optional diagnostics use fixed event names rather than message payloads, device names,
window coordinates, or transcript metadata. Warnings and errors remain enabled without the flag.

## Verification

Use the narrowest check that covers the change while iterating:

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test:changed
npm run test:unit
npm run test:integration
npm run test:security
npm run test:coverage:critical
npm run test:e2e:smoke
npm run test:e2e:audio
```

The full project gate is:

```bash
npm run verify
```

Build the application code with:

```bash
npm run build
```

For an Apple Silicon macOS packaging check, create an unsigned unpacked artifact and inspect it:

```bash
npm run build:unpack
npm run test:packaged -- --artifact dist/mac-arm64/Saywave.app
open dist/mac-arm64/Saywave.app
```

The packaged check launches the app with a temporary profile and closes it after the checks. The
`open` command starts the app normally so you can complete first-run setup yourself.

The fixture-based tests use deterministic audio, fake providers, injected ports, and temporary
profiles. They do not record ambient audio, call cloud providers, download models, or touch your
normal settings, History, Keychain, clipboard, or Application Support data. Physical microphone,
Accessibility-backed Insert, and visual behavior still need deliberate human checks.
