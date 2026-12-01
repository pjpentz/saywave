# Fixture audio

These files are repository-owned, small WAV fixtures for unattended Electron audio tests.
They are never selected from renderer input: the main-process E2E launch parser accepts only
the IDs in `manifest.json` and checks each SHA-256 before enabling Chromium fake media.

`known.wav` is intelligible synthesized speech, not a tone or a recording of a person. To
regenerate a replacement with current product wording, use the built-in macOS Samantha voice and
FFmpeg without network access:

```sh
say -v Samantha -o known.aiff 'Saywave fixture audio confirms the recording boundary.'
ffmpeg -y -i known.aiff -ar 16000 -ac 1 -c:a pcm_s16le known.wav
```

`silence.wav` and `too-short.wav` were generated locally with:

```sh
ffmpeg -y -f lavfi -i anullsrc=r=16000:cl=mono -t 1 -c:a pcm_s16le silence.wav
ffmpeg -y -f lavfi -i anullsrc=r=16000:cl=mono -t 0.05 -c:a pcm_s16le too-short.wav
```

The manifest records expected text, duration, format, SHA-256, and provenance. Regenerate only
when the manifest checksums and metadata are updated in the same change.
