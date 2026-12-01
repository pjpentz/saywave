import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  AudioService,
  isRecordingDurationWithinLimit,
  MAX_RECORDING_DURATION_SECONDS
} from '../src/main/features/transcription/AudioService.ts'
import { MAX_SESSION_AUDIO_BLOB_BYTES } from '../src/main/features/transcription/AudioSessionFiles.ts'

const pcmWav = (samples: readonly number[], sampleRate = 16000, channels = 1): Buffer => {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((sample, index) => data.writeInt16LE(sample, index * 2))
  const wav = Buffer.alloc(44 + data.length)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(channels, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * channels * 2, 28)
  wav.writeUInt16LE(channels * 2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(data.length, 40)
  data.copy(wav, 44)
  return wav
}

const streamingPcmWav = (samples: readonly number[], sampleRate = 16000, channels = 1): Buffer => {
  const wav = pcmWav(samples, sampleRate, channels)
  wav.writeUInt32LE(0xfffffff7, 4)
  wav.writeUInt32LE(0xffffffd3, 40)
  return wav
}

const readPcm16Samples = (wav: Buffer): number[] => {
  const samples: number[] = []
  for (let offset = 44; offset < wav.length; offset += 2) samples.push(wav.readInt16LE(offset))
  return samples
}

const assertNormalizedWavHeader = (wav: Buffer, expectedDataSize: number): void => {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  assert.equal(wav.readUInt16LE(20), 1)
  assert.equal(wav.readUInt16LE(22), 1)
  assert.equal(wav.readUInt32LE(24), 16000)
  assert.equal(wav.readUInt32LE(28), 32000)
  assert.equal(wav.readUInt16LE(32), 2)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.readUInt32LE(40), expectedDataSize)
}

test('recording duration limit accepts the exact boundary and rejects one PCM frame beyond it', () => {
  const bytesPerSecond = 16000 * 2
  assert.equal(
    isRecordingDurationWithinLimit(MAX_RECORDING_DURATION_SECONDS * bytesPerSecond, 16000, 2),
    true
  )
  assert.equal(
    isRecordingDurationWithinLimit(MAX_RECORDING_DURATION_SECONDS * bytesPerSecond + 2, 16000, 2),
    false
  )
})

test('normalizes valid 16 kHz mono PCM and detects audible samples in-process', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'saywave-audio-service-'))
  try {
    const source = join(directory, 'source.wav')
    const output = join(directory, 'output.wav')
    const wav = pcmWav([0, 1200, -1200, 600])
    await writeFile(source, wav)
    const service = new AudioService()
    await service.convertAudioToWav16kHz(source, output)
    assert.deepEqual(await readFile(output), wav)
    assert.equal(await service.hasAudibleContent(output), true)
    // The dictation audio must not be readable by other accounts on a shared Mac.
    assert.equal((await stat(output)).mode & 0o777, 0o600)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('resamples 48 kHz mono PCM to a valid 16 kHz mono WAV', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'saywave-audio-service-'))
  try {
    const source = join(directory, 'source-48k.wav')
    const output = join(directory, 'output-16k.wav')
    await writeFile(source, pcmWav([1000, 1000, 1000, -1000, -1000, -1000], 48000))
    await new AudioService().convertAudioToWav16kHz(source, output)
    const normalized = await readFile(output)
    assertNormalizedWavHeader(normalized, 4)
    assert.deepEqual(readPcm16Samples(normalized), [1000, -1000])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('downmixes 48 kHz stereo PCM before deterministic 16 kHz resampling', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'saywave-audio-service-'))
  try {
    const source = join(directory, 'source-stereo.wav')
    const output = join(directory, 'output-mono.wav')
    await writeFile(
      source,
      pcmWav([1000, -1000, 1000, -1000, 1000, -1000, 3000, 1000, 3000, 1000, 3000, 1000], 48000, 2)
    )
    await new AudioService().convertAudioToWav16kHz(source, output)
    const normalized = await readFile(output)
    assertNormalizedWavHeader(normalized, 4)
    assert.deepEqual(readPcm16Samples(normalized), [0, 2000])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('normalizes the exact recorder streaming-WAV sentinel header and appended PCM', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'saywave-audio-service-'))
  try {
    const source = join(directory, 'streaming-source.wav')
    const output = join(directory, 'streaming-output.wav')
    await writeFile(source, streamingPcmWav([1000, 1000, 1000, -1000, -1000, -1000], 48000))
    const service = new AudioService()
    await service.convertAudioToWav16kHz(source, output)
    const normalized = await readFile(output)
    assertNormalizedWavHeader(normalized, 4)
    assert.deepEqual(readPcm16Samples(normalized), [1000, -1000])
    assert.equal(await service.hasAudibleContent(source), true)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('returns false for silence and rejects malformed or unsupported WAV input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'saywave-audio-service-'))
  try {
    const silence = join(directory, 'silence.wav')
    const malformed = join(directory, 'malformed.wav')
    const rateBelowRange = join(directory, 'rate-below-range.wav')
    const rateAboveRange = join(directory, 'rate-above-range.wav')
    const inconsistentByteRate = join(directory, 'inconsistent-byte-rate.wav')
    const unsupportedCodec = join(directory, 'unsupported-codec.wav')
    const corruptStreamingSize = join(directory, 'corrupt-streaming-size.wav')
    await writeFile(silence, pcmWav([0, 0, 0]))
    await writeFile(malformed, Buffer.from('not a wav'))
    // 22050 was previously rejected by a fixed rate set. Capture negotiates whatever
    // the device supports, so admission is now a range plus header-consistency checks.
    await writeFile(rateBelowRange, pcmWav([1], 4000))
    await writeFile(rateAboveRange, pcmWav([1], 192001))
    const inconsistentWav = pcmWav([1], 22050)
    inconsistentWav.writeUInt32LE(22050 * 4, 28)
    await writeFile(inconsistentByteRate, inconsistentWav)
    const codecWav = pcmWav([1])
    codecWav.writeUInt16LE(3, 20)
    await writeFile(unsupportedCodec, codecWav)
    const corruptWav = streamingPcmWav([1])
    corruptWav.writeUInt32LE(0xffffffd2, 40)
    await writeFile(corruptStreamingSize, corruptWav)
    const service = new AudioService()
    assert.equal(await service.hasAudibleContent(silence), false)
    await assert.rejects(service.hasAudibleContent(malformed), /valid WAV/)
    await assert.rejects(service.hasAudibleContent(rateBelowRange), /supported PCM16 WAV/)
    await assert.rejects(service.hasAudibleContent(rateAboveRange), /supported PCM16 WAV/)
    await assert.rejects(service.hasAudibleContent(inconsistentByteRate), /supported PCM16 WAV/)
    await assert.rejects(service.hasAudibleContent(unsupportedCodec), /supported PCM16 WAV/)
    await assert.rejects(service.hasAudibleContent(corruptStreamingSize), /valid WAV/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('cleans temporary source and processed files after invalid or silent blob processing', async () => {
  const service = new AudioService()
  await assert.rejects(service.processAudioBlob(Buffer.from('not a wav')), /valid WAV/)
  await assert.rejects(service.processAudioBlob(pcmWav([0, 0, 0])), /No audible content/)

  const result = await service.processAudioBlob(pcmWav([1000, -1000]))
  assert.equal((await stat(result.processedFilePath)).isFile(), true)
  assert.equal((await stat(result.processedFilePath)).mode & 0o777, 0o600)
  result.cleanup()
  await assert.rejects(stat(result.processedFilePath))
})

test('a device-rate recording outside the previous fixed set still converts to 16 kHz mono', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'saywave-audio-service-'))
  try {
    const source = join(directory, 'source.wav')
    const output = join(directory, 'output.wav')
    await writeFile(source, pcmWav([1000, 2000, 3000, 4000, 5000, 6000], 32000))
    const service = new AudioService()
    await service.convertAudioToWav16kHz(source, output)
    const converted = await readFile(output)
    assertNormalizedWavHeader(converted, 6)
    assert.equal(readPcm16Samples(converted).length, 3)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('the duration guard never binds before the 25 MB blob cap at the 16 kHz mono capture rate', () => {
  const bytesPerSecond = 16000 * 2
  const secondsAllowedByBlobCap = MAX_SESSION_AUDIO_BLOB_BYTES / bytesPerSecond
  assert.ok(
    MAX_RECORDING_DURATION_SECONDS > secondsAllowedByBlobCap,
    'the byte cap must be the limit that binds, so a limit-stopped recording is never rejected as too long'
  )
  assert.equal(isRecordingDurationWithinLimit(MAX_SESSION_AUDIO_BLOB_BYTES, 16000, 2), true)
})
