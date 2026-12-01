import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import type {
  CaptureFormat,
  MicrophoneCaptureHandlers,
  MicrophoneCapturePort,
  MicrophonePermissionPort
} from '../features/transcription/capture/MicrophoneCapturePort'
import type { E2eFixtureLaunchConfig } from './E2eFixtureLaunchConfig'

const MAX_FIXTURE_AUDIO_BYTES = 1024 * 1024
const FIXTURE_SAMPLE_RATE = 16000
const BYTES_PER_FRAME = 2
/** Delivery cadence; the native unit hands over buffers on a similar schedule. */
const CHUNK_MILLISECONDS = 20
const BYTES_PER_CHUNK = (FIXTURE_SAMPLE_RATE * BYTES_PER_FRAME * CHUNK_MILLISECONDS) / 1000

export interface E2eFixtureMicrophonePortDependencies {
  readFile?: (path: string) => Buffer
  setTimeout?: (callback: () => void, milliseconds: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

interface FixtureDelivery {
  handlers: MicrophoneCaptureHandlers
  offset: number
}

/**
 * The fixture implementation of the capture seam: replays the launch's verified
 * WAV into `CaptureService` in real time, the way the native unit delivers the
 * microphone. Composed only from a validated fixture-audio launch config, so it
 * reads exactly one allowlisted file, re-verifies its checksum on every read, and
 * accepts no arguments from any renderer.
 */
export class E2eFixtureMicrophonePort implements MicrophoneCapturePort {
  private readonly readFile: (path: string) => Buffer
  private readonly schedule: (callback: () => void, milliseconds: number) => unknown
  private readonly unschedule: (handle: unknown) => void
  private pcm: Buffer | null = null
  private delivery: FixtureDelivery | null = null
  private timer: unknown = null

  public constructor(
    private readonly config: Pick<E2eFixtureLaunchConfig, 'fixturePath' | 'fixtureChecksum'>,
    dependencies: E2eFixtureMicrophonePortDependencies = {}
  ) {
    this.readFile = dependencies.readFile ?? readFileSync
    this.schedule = dependencies.setTimeout ?? ((callback, ms) => setTimeout(callback, ms))
    this.unschedule = dependencies.clearTimeout ?? ((handle) => clearTimeout(handle as never))
  }

  public async prepare(): Promise<void> {
    this.loadFixture()
  }

  public async start(handlers: MicrophoneCaptureHandlers): Promise<CaptureFormat> {
    if (this.delivery) throw new Error('Fixture-audio capture is already delivering')
    this.loadFixture()
    this.delivery = { handlers, offset: 0 }
    this.timer = this.schedule(this.deliverNextChunk, CHUNK_MILLISECONDS)
    return { sampleRate: FIXTURE_SAMPLE_RATE }
  }

  public async stop(): Promise<void> {
    this.cancelDelivery()
  }

  public dispose(): void {
    this.cancelDelivery()
    this.pcm = null
  }

  private cancelDelivery(): void {
    if (this.timer !== null) this.unschedule(this.timer)
    this.timer = null
    this.delivery = null
  }

  private readonly deliverNextChunk = (): void => {
    this.timer = null
    const delivery = this.delivery
    const pcm = this.pcm
    if (!delivery || !pcm) return
    const end = Math.min(pcm.length, delivery.offset + BYTES_PER_CHUNK)
    const chunk = Buffer.from(pcm.subarray(delivery.offset, end))
    delivery.offset = end
    if (chunk.length > 0) delivery.handlers.onAudio(chunk)
    // Past the end of the fixture the device stays open and silent, like a quiet room,
    // until the scenario stops it.
    if (delivery.offset < pcm.length) {
      this.timer = this.schedule(this.deliverNextChunk, CHUNK_MILLISECONDS)
    }
  }

  private loadFixture(): void {
    if (this.pcm) return
    const bytes = this.readFile(this.config.fixturePath)
    if (bytes.length === 0 || bytes.length > MAX_FIXTURE_AUDIO_BYTES) {
      throw new Error('Fixture-audio source exceeds its bounded payload size')
    }
    const checksum = createHash('sha256').update(bytes).digest('hex')
    if (checksum !== this.config.fixtureChecksum) {
      throw new Error('Fixture-audio checksum verification failed')
    }
    this.pcm = readPcm16MonoWav(bytes)
  }
}

/** Fixture launches never touch the system prompt; the profile is temporary and the device fake. */
export const createE2eFixturePermissionPort = (): MicrophonePermissionPort => ({
  getStatus: () => 'granted',
  request: async () => true
})

/** Strict reader for the manifest's declared format: 16 kHz, mono, PCM16, one data chunk. */
const readPcm16MonoWav = (wav: Buffer): Buffer => {
  if (
    wav.length < 12 ||
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw new Error('Fixture-audio file is not a WAV container')
  }
  let offset = 12
  let formatSeen = false
  while (offset + 8 <= wav.length) {
    const chunkId = wav.toString('ascii', offset, offset + 4)
    const chunkSize = wav.readUInt32LE(offset + 4)
    const bodyStart = offset + 8
    const bodyEnd = bodyStart + chunkSize
    if (bodyEnd > wav.length) throw new Error('Fixture-audio chunk exceeds the file')
    if (chunkId === 'fmt ') {
      if (
        chunkSize < 16 ||
        wav.readUInt16LE(bodyStart) !== 1 ||
        wav.readUInt16LE(bodyStart + 2) !== 1 ||
        wav.readUInt32LE(bodyStart + 4) !== FIXTURE_SAMPLE_RATE ||
        wav.readUInt16LE(bodyStart + 14) !== 16
      ) {
        throw new Error('Fixture-audio format is not 16 kHz mono PCM16')
      }
      formatSeen = true
    } else if (chunkId === 'data') {
      if (!formatSeen) throw new Error('Fixture-audio data precedes its format')
      if (chunkSize % BYTES_PER_FRAME !== 0)
        throw new Error('Fixture-audio data is not whole frames')
      return wav.subarray(bodyStart, bodyEnd)
    }
    offset = bodyEnd + (chunkSize % 2)
  }
  throw new Error('Fixture-audio file has no data chunk')
}
