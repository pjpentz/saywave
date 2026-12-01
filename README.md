# Saywave

Saywave is a macOS dictation app. Record from anywhere, transcribe with local Whisper or OpenAI,
then review, transform, copy, or insert the text into another app.

**Status:** a personal project, shared as-is. I'm not taking bug reports, feature requests, or pull
requests, but you're welcome to fork it under the [MIT license](LICENSE).

## Before you start

Saywave currently requires:

- An Apple Silicon Mac running macOS 12 or later.
- Node `>=22.12 <23` running as arm64.
- npm `>=10`.
- Internet access to install dependencies. A local Whisper model is a separate download that you
  choose during setup.

There is no supported Windows, Linux, or Intel Mac setup. If Node or npm is missing, you can install
the required version without changing the project. The agent workflow below checks the requirements
and tells you what needs attention if it cannot continue.

## Ask an AI agent to build it

Start with the local app build if you want to try Saywave as a desktop app. You get the app icon,
first-run setup, menu-bar controls, and packaged runtime. Use development mode if you want to inspect
or change the source.

Copy this prompt into a coding agent:

```text
Set up Saywave on this Mac.

If the repository is not already open, clone https://github.com/pjpentz/saywave.git. Follow the
repository instructions, check that this machine meets the documented requirements, install the
dependencies, build the local macOS app, and verify the packaged artifact. If setup succeeds, open
the app and tell me where it was built. If anything blocks setup, tell me what is missing and the
next step I should take.

Do not download a Whisper model, ask for an API key, or change macOS security settings. Leave the
first-run choices and permission prompts to me. Once the app opens, let me know that I can finish
setup by following the on-screen steps.
```

The prompt authorizes the agent to clone and build this repository. It does not authorize paid API
calls or model downloads.

## Build it yourself

With the requirements above in place, run:

```bash
git clone https://github.com/pjpentz/saywave.git
cd saywave
npm ci
npm run build:unpack
npm run test:packaged -- --artifact dist/mac-arm64/Saywave.app
open dist/mac-arm64/Saywave.app
```

The app is created at `dist/mac-arm64/Saywave.app`. It is an unsigned local developer artifact, not
a distributable release. Rebuilding it can make macOS ask for Accessibility or Keychain permission
again.

This repository is source-first. It does not offer a downloadable app, DMG, GitHub Release, or
consumer installation flow. There is no Developer ID signing, notarization, or auto-update. Apple
Silicon macOS is the supported development and demonstration platform.

## Run in development

Use development mode when you want source maps, live reload, and an isolated development profile:

```bash
npm run dev
```

Development mode stores its profile in `~/Library/Application Support/Saywave-Development`. A
packaged build uses `~/Library/Application Support/Saywave`.

Before evaluating a code change, run the full project gate:

```bash
npm run verify
```

It checks formatting, linting, types, unit and integration tests, the application build, and package
inputs.

## First run

Saywave walks through transcription setup, Microphone access, Accessibility, and a practice
dictation. Later launches skip onboarding and start Saywave in normal mode.

Choose one transcription path:

- **On this Mac.** Install an English Whisper model: Base, about 150 MB; Small, about 500 MB; or
  Medium, about 1.5 GB. The download comes from Hugging Face, Saywave verifies its size and SHA-256,
  and transcription runs on the Mac. This path requires Apple Silicon.
- **OpenAI cloud.** Enter an OpenAI API key. Saywave stores it in macOS Keychain. Cloud transcription
  sends recording audio to OpenAI. Optional OpenAI transforms send transcript text and transform
  instructions to OpenAI.

Accessibility permission is required for the supported first-run flow and for **Stop & Insert**,
which pastes into the focused app. Review and Copy do not run that insertion automation.

If a rebuilt app loses insertion access, enable that exact build in **System Settings > Privacy &
Security > Accessibility**, then quit and reopen Saywave.

## Privacy

Saywave stores transcript history and settings on the Mac. It stores the OpenAI key separately in
macOS Keychain. The code has no telemetry, analytics, accounts, advertising, hosted backend, or
automatic-update client.

Opening Saywave does not upload a recording or transcript. OpenAI requests happen only when you
choose an OpenAI feature. Installing a local model downloads that model from Hugging Face. After the
model is installed, local transcription with no transform keeps dictation audio and transcript text
on the Mac.

Read the [privacy policy](docs/privacy.md) for storage locations, temporary audio, network requests,
clipboard behavior, and deletion limits.

## Current limits

- Windows, Linux, and Intel macOS are not supported development workflows.
- Offline transcription is Apple Silicon only because the bundled Whisper runtime is arm64.
- Insert can fail if macOS has not authorized the current build for Accessibility.
- Removing the app does not remove its Application Support profile or Keychain item.

## Test fixtures

The audio end-to-end checks use repository-owned fixtures, fake providers, and temporary profiles.
They do not use your microphone, settings, History, Keychain, clipboard, installed models, or cloud
account.

```bash
npm run test:e2e:smoke
npm run test:e2e:audio
```

## Project notes

- [Development](docs/development.md)
- [Architecture](docs/architecture.md)
- [Design note: native microphone capture](docs/native-microphone-capture.md)
- [Privacy](docs/privacy.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

## License

Saywave is available under the [MIT License](LICENSE).
