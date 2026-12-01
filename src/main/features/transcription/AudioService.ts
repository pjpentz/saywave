import { promises as fs, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'

import { MAX_SESSION_AUDIO_BLOB_BYTES } from './AudioSessionFiles'

const WAV_HEADER_READ_BYTES = 64 * 1024
const PCM_RMS_AUDIBLE_THRESHOLD = 33
const TARGET_SAMPLE_RATE = 16000
const TARGET_CHANNELS = 1
const PCM_16_BIT_BYTES = 2
/**
 * Main-process sanity guard against a forged header, deliberately kept above what
 * MAX_SESSION_AUDIO_BLOB_BYTES can hold. At the 16 kHz mono capture rate the 25 MB
 * blob cap is reached at 819s, so the byte cap stays the only limit that binds and
 * a recording stopped at its own product limit is never rejected as "too long".
 */
export const MAX_RECORDING_DURATION_SECONDS = 15 * 60
/**
 * A device may negotiate any rate its hardware supports, so admission is a validated
 * range rather than a fixed set; the byteRate/blockAlign consistency checks below are
 * what actually reject a malformed header.
 */
const MIN_SUPPORTED_SAMPLE_RATE = 8000
const MAX_SUPPORTED_SAMPLE_RATE = 192000
// extendable-media-recorder-wav-encoder writes these placeholders when MediaRecorder streams
// headerless PCM chunks after its initial WAV header.
const STREAMING_WAV_RIFF_SIZE_SENTINEL = 0xfffffff7
const STREAMING_WAV_DATA_SIZE_SENTINEL = 0xffffffd3

interface WavPcmMetadata {
  dataOffset: number
  dataSize: number
  channels: number
  sampleRate: number
  blockAlign: number
}

interface AudioProcessingResult {
  processedFilePath: string
  cleanup: () => void
}

export const isRecordingDurationWithinLimit = (
  dataSize: number,
  sampleRate: number,
  blockAlign: number
): boolean =>
  Number.isSafeInteger(dataSize) &&
  dataSize <= MAX_RECORDING_DURATION_SECONDS * sampleRate * blockAlign

/** Normalizes recorder-produced PCM WAV files without a runtime FFmpeg dependency. */
export class AudioService {
  private readonly tempFiles = new Set<string>()

  async convertAudioToWav16kHz(inputPath: string, outputPath: string): Promise<void> {
    const metadata = await this.readWavMetadata(inputPath)
    const file = await fs.open(inputPath, 'r')
    let input: Buffer
    try {
      input = Buffer.alloc(metadata.dataSize)
      const { bytesRead } = await file.read(input, 0, input.length, metadata.dataOffset)
      if (bytesRead !== input.length) throw new Error('Recorded audio is not a valid WAV file.')
    } finally {
      await file.close()
    }

    const normalized = this.normalizePcm16(input, metadata)
    await fs.writeFile(outputPath, this.createPcm16Wav(normalized), { flag: 'wx', mode: 0o600 })
  }

  async hasAudibleContent(audioFilePath: string): Promise<boolean> {
    const metadata = await this.readWavMetadata(audioFilePath)
    const file = await fs.open(audioFilePath, 'r')
    let sumSquares = 0
    let samples = 0
    try {
      const buffer = Buffer.allocUnsafe(64 * 1024)
      let position = metadata.dataOffset
      const end = metadata.dataOffset + metadata.dataSize
      while (position < end) {
        const bytesToRead = Math.min(buffer.length, end - position)
        const { bytesRead } = await file.read(buffer, 0, bytesToRead, position)
        if (bytesRead === 0) break
        for (let offset = 0; offset + 1 < bytesRead; offset += 2) {
          const sample = buffer.readInt16LE(offset)
          sumSquares += sample * sample
          samples += 1
        }
        position += bytesRead
      }
    } finally {
      await file.close()
    }
    return samples > 0 && Math.sqrt(sumSquares / samples) > PCM_RMS_AUDIBLE_THRESHOLD
  }

  async processAudioBlob(audioBuffer: Buffer): Promise<AudioProcessingResult> {
    if (audioBuffer.byteLength > MAX_SESSION_AUDIO_BLOB_BYTES) {
      throw new Error('The recording is too large. Please record a shorter clip.')
    }
    const fileId = randomUUID()
    const rawFilePath = join(tmpdir(), `recording-${fileId}-raw.wav`)
    const processedFilePath = join(tmpdir(), `recording-${fileId}-processed.wav`)
    this.tempFiles.add(rawFilePath)
    this.tempFiles.add(processedFilePath)
    try {
      await fs.writeFile(rawFilePath, audioBuffer, { flag: 'wx', mode: 0o600 })
      await this.convertAudioToWav16kHz(rawFilePath, processedFilePath)
      if (!(await this.hasAudibleContent(processedFilePath))) {
        throw new Error('No audible content detected in the recording.')
      }
      return {
        processedFilePath,
        cleanup: () => this.cleanupFiles([rawFilePath, processedFilePath])
      }
    } catch (error) {
      this.cleanupFiles([rawFilePath, processedFilePath])
      throw error
    }
  }

  private async readWavMetadata(filePath: string): Promise<WavPcmMetadata> {
    const stat = await fs.stat(filePath)
    if (stat.size > MAX_SESSION_AUDIO_BLOB_BYTES) {
      throw new Error('The recording is too large. Please record a shorter clip.')
    }
    if (stat.size < 44) throw new Error('Recorded audio is not a valid WAV file.')
    const file = await fs.open(filePath, 'r')
    try {
      const bytesToRead = Math.min(stat.size, WAV_HEADER_READ_BYTES)
      const buffer = Buffer.alloc(bytesToRead)
      const { bytesRead } = await file.read(buffer, 0, bytesToRead, 0)
      if (
        bytesRead < 12 ||
        buffer.toString('ascii', 0, 4) !== 'RIFF' ||
        buffer.toString('ascii', 8, 12) !== 'WAVE'
      ) {
        throw new Error('Recorded audio is not a valid WAV file.')
      }
      const riffSize = buffer.readUInt32LE(4)
      const isStreamingWav = riffSize === STREAMING_WAV_RIFF_SIZE_SENTINEL
      if (!isStreamingWav && riffSize + 8 > stat.size) {
        throw new Error('Recorded audio is not a valid WAV file.')
      }
      let offset = 12
      let format: Omit<WavPcmMetadata, 'dataOffset' | 'dataSize'> | undefined
      let data: Pick<WavPcmMetadata, 'dataOffset' | 'dataSize'> | undefined
      while (offset + 8 <= bytesRead) {
        const id = buffer.toString('ascii', offset, offset + 4)
        const size = buffer.readUInt32LE(offset + 4)
        const chunkStart = offset + 8
        const chunkEnd = chunkStart + size
        if (id === 'fmt ') {
          if (chunkEnd > stat.size) throw new Error('Recorded audio is not a valid WAV file.')
          if (size < 16 || chunkEnd > bytesRead)
            throw new Error('Recorded audio has an unsupported WAV format.')
          const audioFormat = buffer.readUInt16LE(chunkStart)
          const channels = buffer.readUInt16LE(chunkStart + 2)
          const sampleRate = buffer.readUInt32LE(chunkStart + 4)
          const byteRate = buffer.readUInt32LE(chunkStart + 8)
          const blockAlign = buffer.readUInt16LE(chunkStart + 12)
          const bitsPerSample = buffer.readUInt16LE(chunkStart + 14)
          if (
            audioFormat !== 1 ||
            (channels !== 1 && channels !== 2) ||
            !Number.isInteger(sampleRate) ||
            sampleRate < MIN_SUPPORTED_SAMPLE_RATE ||
            sampleRate > MAX_SUPPORTED_SAMPLE_RATE ||
            bitsPerSample !== 16 ||
            blockAlign !== channels * PCM_16_BIT_BYTES ||
            byteRate !== sampleRate * blockAlign
          ) {
            throw new Error('Recorded audio must be supported PCM16 WAV audio.')
          }
          format = { channels, sampleRate, blockAlign }
        } else if (id === 'data') {
          if (isStreamingWav && size === STREAMING_WAV_DATA_SIZE_SENTINEL) {
            const actualDataSize = stat.size - chunkStart
            if (!format || actualDataSize <= 0 || actualDataSize % format.blockAlign !== 0) {
              throw new Error('Recorded audio is not a valid WAV file.')
            }
            data = { dataOffset: chunkStart, dataSize: actualDataSize }
            break
          }
          if (size === 0 || chunkEnd > stat.size) {
            throw new Error('Recorded audio is not a valid WAV file.')
          }
          data = { dataOffset: chunkStart, dataSize: size }
        } else if (chunkEnd > stat.size) {
          throw new Error('Recorded audio is not a valid WAV file.')
        }
        offset = chunkEnd + (size % 2)
      }
      if (!format || !data || data.dataSize % format.blockAlign !== 0) {
        throw new Error('Recorded audio is not a valid WAV file.')
      }
      if (!isRecordingDurationWithinLimit(data.dataSize, format.sampleRate, format.blockAlign)) {
        throw new Error('The recording is too long. Please record a shorter clip.')
      }
      return { ...data, ...format }
    } finally {
      await file.close()
    }
  }

  private normalizePcm16(input: Buffer, metadata: WavPcmMetadata): Buffer {
    // Capture now negotiates 16 kHz mono, so the common path needs no resampling at
    // all. Interpolating it would cost ~12.5M frame iterations at the blob ceiling
    // and could only lose precision against an already-correct signal.
    if (metadata.sampleRate === TARGET_SAMPLE_RATE && metadata.channels === TARGET_CHANNELS) {
      return input
    }
    const inputFrames = input.length / metadata.blockAlign
    const outputFrames = Math.max(
      1,
      Math.floor((inputFrames * TARGET_SAMPLE_RATE) / metadata.sampleRate)
    )
    const output = Buffer.alloc(outputFrames * PCM_16_BIT_BYTES)

    for (let outputFrame = 0; outputFrame < outputFrames; outputFrame += 1) {
      const sourcePosition = (outputFrame * metadata.sampleRate) / TARGET_SAMPLE_RATE
      const firstFrame = Math.min(Math.floor(sourcePosition), inputFrames - 1)
      const secondFrame = Math.min(firstFrame + 1, inputFrames - 1)
      const fraction = sourcePosition - firstFrame
      const first = this.downmixFrame(input, firstFrame, metadata)
      const second = this.downmixFrame(input, secondFrame, metadata)
      const interpolated = Math.round(first + (second - first) * fraction)
      output.writeInt16LE(Math.max(-32768, Math.min(32767, interpolated)), outputFrame * 2)
    }
    return output
  }

  private downmixFrame(input: Buffer, frameIndex: number, metadata: WavPcmMetadata): number {
    const offset = frameIndex * metadata.blockAlign
    if (metadata.channels === 1) return input.readInt16LE(offset)
    return Math.round((input.readInt16LE(offset) + input.readInt16LE(offset + 2)) / 2)
  }

  private createPcm16Wav(samples: Buffer): Buffer {
    const wav = Buffer.alloc(44 + samples.length)
    wav.write('RIFF', 0)
    wav.writeUInt32LE(wav.length - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(TARGET_CHANNELS, 22)
    wav.writeUInt32LE(TARGET_SAMPLE_RATE, 24)
    wav.writeUInt32LE(TARGET_SAMPLE_RATE * TARGET_CHANNELS * PCM_16_BIT_BYTES, 28)
    wav.writeUInt16LE(TARGET_CHANNELS * PCM_16_BIT_BYTES, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(samples.length, 40)
    samples.copy(wav, 44)
    return wav
  }

  private cleanupFiles(filePaths: readonly string[]): void {
    for (const filePath of filePaths) {
      try {
        rmSync(filePath, { force: true })
      } catch {
        // Cleanup is best-effort; the session handler separately reports its own cleanup failures.
      }
      this.tempFiles.delete(filePath)
    }
  }
}
