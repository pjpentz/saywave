# Privacy policy

Last updated: 2026-08-28

Saywave is a macOS desktop dictation app. This policy covers version `0.1.0-alpha.1` built from this
source. The policy must be updated when these data flows change.

## Short version

Saywave records only after you start a dictation. Local Whisper transcribes the recording on your
Mac. GPT Transcribe sends the recording to OpenAI. An OpenAI transform sends the transcript and
transform instructions to OpenAI. Saywave stores transcripts and settings on your Mac. It stores
your OpenAI API key in macOS Keychain, not in the settings file.

The code has no telemetry, analytics, crash-reporting, account, advertising, hosted-backend, or
automatic-update client. The optional features below do make network requests.

## What Saywave stores on your Mac

In a normal macOS run, Saywave sets its Electron profile directory to
`~/Library/Application Support/Saywave`. A development run uses
`~/Library/Application Support/Saywave-Development` instead. The items below are stored under
that profile unless noted otherwise.

The first public release starts directly with the Saywave profile and `saywave` Keychain
service. It does not inspect or migrate profiles, models, or Keychain items created under an earlier
product identity.

| Data                                | Location and format                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | How long it remains                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transcript history                  | `history-entries/<hashed-id>.json` stores each full, unencrypted entry, including the original transcript after you edit it in Review. `history-index/<hashed-id>.json` stores its id, timestamp, and current list preview. During a save, `history-operation.json` can briefly contain the next full entry so an interrupted operation can finish after restart. `history-migration-v2.json` records that migration completed. An upgraded profile also keeps its previous `history.json` byte-for-byte as a migration backup. | Active per-entry files remain until you delete that entry or use **Delete all history**. The operation journal is removed after the operation completes or recovers. The retained legacy `history.json` is not changed or removed by those controls; it remains until you delete that file or the profile manually. There is no automatic expiry. |
| Settings and saved transforms       | `settings.json`, an unencrypted JSON file. It includes selected models, keyboard shortcuts, theme, window and onboarding preferences, transform names and instructions, selected transform and model IDs, and OpenAI-key status metadata, including a masked hint (`sk-…` plus the key's last four characters). It does not contain the full OpenAI key.                                                                                                                                                                        | Until changed or reset by the app. This source build has no control that deletes the whole profile.                                                                                                                                                                                                                                               |
| Window placement                    | Electron Store's default JSON store in the same profile directory, containing the saved Review-window and dictation-overlay positions.                                                                                                                                                                                                                                                                                                                                                                                          | Until changed or the profile is removed.                                                                                                                                                                                                                                                                                                          |
| Local transcription models          | `models/ggml-<model>.bin`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Until you uninstall the model in Saywave or remove the profile.                                                                                                                                                                                                                                                                                   |
| Interrupted Whisper-model downloads | `models/temp/<model>.downloading` and a small `.resume.json` file containing model identity, expected size, checksum, and download ETag.                                                                                                                                                                                                                                                                                                                                                                                        | A resumable network/timeout interruption can remain for a later resume; completed installs and non-resumable failures remove these files. Uninstalling that model also removes its partial download files.                                                                                                                                        |
| OpenAI API key                      | A macOS Keychain item with service name `saywave` and the OpenAI key name as its account.                                                                                                                                                                                                                                                                                                                                                                                                                                       | Until you delete the key in Settings (or delete the Keychain item yourself).                                                                                                                                                                                                                                                                      |

This is plain local-file storage; the history and settings files are not encrypted by Saywave.
macOS account protections still apply to your user profile and Keychain.

## Recording audio and temporary files

Saywave captures microphone audio during a dictation. Onboarding can also open a live microphone
stream after you choose **Enable microphone**; that stream drives the on-screen level meter and is
closed when you leave the microphone step. It is not saved or sent for transcription.

For each submitted dictation Saywave writes a raw WAV file and a normalized 16 kHz mono WAV file to
the operating system temporary directory (on macOS, normally `/var/folders/.../T/`). The names
contain random UUIDs, not transcript text. The app deletes those temporary files when processing
finishes, including after a handled error or cancellation. Cleanup is best-effort. An app or
operating-system failure can leave the files behind.

Saywave does not keep recordings as part of History. History keeps text, not audio.

## What can leave your machine

Installing or opening Saywave does not start any of the requests in this section.

### OpenAI transcription (audio)

If you select **GPT Transcribe (Cloud)** and record, Saywave reads your OpenAI API key from the
Keychain and uploads the normalized temporary WAV recording to OpenAI's transcription API. The
request contains the audio and the selected transcription model. Unlike an OpenAI transform,
cloud transcription sends audio.

Saving or checking an OpenAI API key also contacts OpenAI's model-list API to validate that key.
That request uses the key but contains no transcript or recording.

### OpenAI transforms (text)

If you select an OpenAI transform and apply it to a transcript, Saywave sends OpenAI the transcript
text, the selected transform instruction, and a fixed instruction describing the rewrite task. It
sends text, not recording audio. If the transform fails, Saywave keeps and uses the untransformed
transcript.

### Local Whisper-model download

When you explicitly install one of the offered local Whisper models, Saywave downloads the model
over HTTPS from Hugging Face or an allowed Hugging Face CDN (`huggingface.co` or `hf.co`). The
download is size- and SHA-256-checked before installation. This request is for a model file, not
your recordings or transcripts.

## Local processing and optional system access

- Local Whisper transcription runs the bundled `whisper-cli` process against the temporary audio
  and local model file. It makes no transcription-provider network request.
- Saywave asks macOS for microphone access when you choose to record.
- Accessibility permission is part of the supported Saywave setup and everyday experience because
  choosing Insert uses Accessibility-controlled keyboard automation. To insert text, Saywave
  temporarily reads the current clipboard (text, HTML, RTF, and image), replaces it with the
  transcript, sends Paste to the focused application, then restores the prior clipboard about
  400 ms later if the clipboard still contains that transcript. Saywave does not persist clipboard
  contents. If there was no prior clipboard content to restore, clipboard capture failed, or the
  restore operation fails, the transcript can remain on the clipboard.
- When you choose Insert, Saywave notes which app is frontmost and, through Accessibility, which
  control in it has focus, so it can tell whether you have since clicked out of that control or
  moved to another app. For a standard native text field it also reads that field's role, its
  position in the window, its current text, and its caret position, so that, if you have moved on
  by the time the transcript is ready, it can write the transcript at the caret and confirm the
  write by reading the field back. When recording starts, Saywave asks the frontmost app to turn on
  its accessibility support so it can report the focused control; apps built on Chromium (Chrome,
  and Electron apps such as Claude or Slack) keep that support on until they quit, which uses
  slightly more memory in those apps. Browser, Electron, and password fields are never
  written this way. These reads stay in memory for the moment of the insert; Saywave does not log
  or persist them.
- If the transcript cannot be written that way, Saywave holds it in memory, shows a small notice,
  and pastes it as described above when you return to that app, or to that text box when the app
  reports which control has focus. If you choose **Copy**,
  do not return within three minutes, quit that app, finish a newer dictation, or quit Saywave, it
  writes the transcript to the clipboard instead and leaves it there. Closing the notice with
  **×** stops waiting without pasting or copying; the transcript remains in History.
- The menu-bar **Copy last transcript** action writes the newest History entry's text to the
  clipboard from the main process. It runs only when you choose it.
- Review and **Copy** do not themselves perform that automation. Choosing **Copy** writes the
  user-visible History or Review text to the clipboard. This explicit renderer action never reads
  the clipboard. Clipboard reads, preservation/restoration, and paste automation remain
  main-process operations.

## Your controls

Choose a local Whisper model and no transform to keep transcription on your Mac; in that state no
transform runs. Delete individual history entries or use **Delete all history** to remove the active
per-entry History files. If the profile was migrated from an older version, its unchanged legacy
`history.json` remains as a migration backup and must be removed manually if you want those imported
transcripts gone from disk. Remove an installed local model from Settings to delete that model file.
Delete the OpenAI key from Settings to remove Saywave's Keychain item.

Removing the application does not delete its profile directory or Keychain item. To remove all
local data held by Saywave, delete the applicable Application Support directory and remove the
`saywave` Keychain item after uninstalling.
