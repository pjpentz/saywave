# Troubleshooting

This guide covers safe, common recovery steps. For where data is stored and what can leave your
Mac, see [Privacy](privacy.md); for system boundaries, see [Architecture](architecture.md).

## Microphone access

Saywave asks for microphone access only when you choose to enable or use it. If recording cannot
start, open **System Settings → Privacy & Security → Microphone**, enable Saywave, then quit and
reopen the app. Check that the intended input device is connected and available to macOS first.

If the microphone disconnects during a dictation, Saywave stops recording and sends the captured
recording through the Review path rather than inserting it into another app. Reconnect the device
and start a new dictation when ready.

While Saywave records, macOS shows its orange microphone control in the menu bar, and Control
Center offers **Mic Mode** choices such as Voice Isolation. Saywave runs Apple's voice processing in
its own process, so the choices appear from the first dictation after launch. Aggregate audio
devices do not support Voice Isolation.

## Insert and Review are different actions

Accessibility permission is required for Saywave's supported setup and everyday experience because
**Insert** sends a paste to the focused application. **Review** opens the transcript for editing and
**Copy** writes visible text to the clipboard; neither action itself performs that native insertion
automation.

If Insert is unavailable, open **System Settings → Privacy & Security → Accessibility**, enable the
exact Saywave app you are running, quit Saywave completely, and relaunch it. After granting
Accessibility during onboarding, use its relaunch action to finish connecting the permission.

Development builds are unsigned, so a rebuild can appear to macOS as a different app. If a prior
Accessibility grant no longer works, remove the stale Saywave entry from the Accessibility list,
enable the rebuilt app, then relaunch it. This is an authorization refresh, not a reason to disable
macOS protections.

## Local models

Offline transcription is available only on Apple Silicon. The model files are portable data, but
the bundled local transcription executable is arm64; a model download cannot enable offline
transcription on an Intel Mac. Use the explicit OpenAI cloud transcription option if it suits your
setup.

Install Base (about 150 MB), Small (about 500 MB), or Medium (about 1.5 GB) from Settings. Allow
free disk space for the download plus roughly 20% during installation. The installer checks the
download's expected size and SHA-256 before it is usable. If a download is interrupted, reopen
Settings and retry the selected model; incomplete files are not activated. If a completed model is
reported missing or invalid, select it in Settings and install it again.

## OpenAI API key and Keychain

OpenAI features need a valid API key. When you explicitly save or check a key, Saywave validates it
with OpenAI before storing it in your macOS login Keychain; the settings file keeps only non-secret
status information. Check for an extra space or character, confirm your network connection and
account access, then try the explicit save again.

An unsigned rebuild can trigger a new Keychain authorization request. Approve the request for the
exact rebuilt app rather than changing the app's security configuration. Removing the app does not
remove its Keychain item or application profile; use the app's key deletion control before
uninstalling if you want to remove the stored key. Deleting a key locally does not revoke it at
OpenAI.

This source baseline reads only the `saywave` Keychain service. It does not inspect keys saved under
an earlier product identity; enter and save the key in Settings when needed.

## Safe recovery

Quit and relaunch Saywave after changing a permission or reconnecting audio hardware. Onboarding runs
during first-time setup. After setup, change the provider, model, microphone, and Accessibility
settings directly in Settings. Preserve error messages and the steps that led to them when reporting
a bug.

Avoid deleting application data or Keychain entries as a first response. Those actions can remove
History, models, settings, or credentials without fixing the underlying permission or hardware
problem.
