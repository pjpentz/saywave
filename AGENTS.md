# Saywave agent instructions

This is the canonical project-instruction file for coding agents and automated reviewers. Keep it
concise and current. Do not duplicate these rules in tool-specific files.

## Product

Saywave is a macOS Electron app for global-hotkey voice recording, transcription, Review editing,
history, and optional text refinement or cross-application insertion. It records dictation and can
read the clipboard and other apps' focused text fields, so most rules below protect user data and
the boundary between the sandboxed renderer and the main process.

Do not push, publish, use paid services, download multi-gigabyte models, or access external
repositories unless the task explicitly authorizes it: each costs money, takes a long time, or acts
outside this checkout.

## Architecture

- `src/main/`: Electron main process, native APIs, application composition, global services.
- `src/main/features/<feature>/`: feature services, IPC handlers, and optional repositories.
- `src/preload/`: the context-isolated renderer bridge.
- `src/renderer/`: React UI. Views are under `views/`; reusable logic components under `components/functional/`; presentational shells under `components/ui/`.
- `src/common/`: shared types, constants, and IPC event definitions.
- `native/macos/`: N-API helpers for microphone capture, overlay placement, and insert targeting.

Keep renderer code free of direct Node, Electron, filesystem, keychain, and native-automation access. Clipboard reads, preservation/restoration, and paste automation stay in the main process. The renderer may write user-visible text to the clipboard only through an explicit user **Copy** action; it never reads the clipboard. Put other native work in the main process and expose only the narrow typed capability a renderer needs. Define IPC channels in `src/common/ipcEvents.ts`; use request/response handlers for calls and events for broadcasts; return structured errors.

Use `WindowManager` for window lifecycle. Preserve `contextIsolation: true` and `nodeIntegration: false`. Keep every renderer window sandboxed, expose only guarded named operations through preload, and authorize each IPC sender. Do not add generic renderer IPC, test IPC available in normal mode, unrestricted navigation, or new sandbox exceptions.

## Privacy and test isolation

- Never log or commit API keys, credentials, transcripts, clipboard contents, or user data.
- Store secrets through `SecureStorageService` in production.
- Automated tests must use deterministic fixtures, temporary profiles/directories, injected ports, and fake providers. They must not read or modify real settings, keychains, clipboard history, models, or application data.
- The fixture-audio harness is E2E-only, checksum-verified, main-controlled, and inactive in packaged/normal mode. Do not widen its IPC or data access.
- Do not make network calls or use real cloud providers in tests unless the task explicitly requires and authorizes them.
- A test must run application code and assert on what it does. Before adding one, name the user-visible failure it would catch; if there is none, do not add it.
- Do not read application source files as text and assert on their contents (class names, copy, call sites, constants). Such tests catch no bugs and break on every edit. `testRegistry` fails the unit gate if a test does this; `securityBaseline` and `packagingBaseline` are the only deliberate configuration lints.
- Pin user-facing copy only through the exported constant that renders it, and only when the wording itself is the contract.

## Commands and verification

Use the narrowest useful command while iterating, then run the applicable gate once after targeted checks are green; the full gate also builds the app.

- Use the Node version in `.nvmrc` for every command.
- Development: `npm run dev`
- Format check: `npm run format:check`
- Lint: `npm run lint`
- Typecheck: `npm run typecheck`
- Quick unit-test check: `npm run test:changed`
- Unit tests: `npm run test:unit`
- Integration tests: `npm run test:integration`
- Full verification gate: `npm run verify`
- Security characterization: `npm run test:security`
- Critical coverage: `npm run test:coverage:critical`
- Fixture smoke/matrix: `npm run test:e2e:smoke`, `npm run test:e2e:audio`
- Packaged inspection/startup smoke (after `npm run build:unpack`): `npm run test:packaged -- --artifact dist/mac-arm64/Saywave.app`
- Production build: `npm run build`
- macOS package: `npm run build:mac` (Windows and Linux are not supported)

Changes to security, privacy, native, provider, persistence, or cross-process behavior also need `npm run test:security`. Characterize known defects honestly rather than changing tests to call them correct.

If installation reports a native-module error, keep its output and address the failing module's
documented prerequisite. Do not run `electron-rebuild`, a native-helper build, or `make`
speculatively: the native-helper build and `make` overwrite checked-in binaries under `resources/`,
and the packaging tests pin the Whisper CLI's checksum.

## Code conventions

- Validate `unknown` at process, IPC, and provider boundaries instead of casting.
- Keep imports ordered external, aliases, parent-relative, local-relative, then styles.
- Explain why in comments. Add JSDoc only where a public API benefits from it.
- Prefer small injected ports at native, filesystem, network, SDK, and time boundaries so business logic remains testable.
- Catch errors at process/IPC/provider boundaries, sanitize user-visible or persisted messages, and do not interpolate raw upstream errors into logs or UI.
- Use Tailwind semantic color/text tokens defined by the project; avoid primitive color classes, color-specific `dark:` overrides, and ad hoc inline typography. Prefer `lucide-react` for standard icons.

## Feature patterns

- Add backend feature logic under `src/main/features/<feature>/`; register composition and handlers in `src/main/index.ts`.
- Add shared IPC/types before exposing a narrow preload method and using it from a renderer hook or context.
- Follow the current Settings, History, and Transcription implementations as the reference patterns.
- AI editing providers implement `IAiEditingProvider` under `src/main/features/settings/providers/` and are registered through `AiProviderManager`. Transcription providers implement `ITranscriptionProvider` under `src/main/features/transcription/providers/`.
- Models are user-managed artifacts. Validate model identifiers and paths, install atomically, and never assume packaged resources are writable.

## Working agreement

- Preserve unrelated user changes in dirty worktrees. Never reset or overwrite them to simplify a task.
- Keep commits focused and semantic (`feat:`, `fix:`, `test:`, `docs:`, `refactor:`).
- Update documentation only when commands, architecture, user-visible behavior, or safety constraints materially change, and keep it concise.
