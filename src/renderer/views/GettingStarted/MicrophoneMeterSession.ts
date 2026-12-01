import { PRODUCT_NAME } from '@common/product'

export type MicrophoneMeterState = 'idle' | 'requesting' | 'live' | 'denied' | 'unavailable'

export interface MicrophoneMeterSnapshot {
  state: MicrophoneMeterState
  level: number
  error: string | null
  /** The display name of the audio track that this session actually opened. */
  deviceName: string | null
}

export interface MicrophoneTrackPort {
  readonly label?: string
  stop(): void
}

export interface MicrophoneStreamPort {
  getTracks(): MicrophoneTrackPort[]
}

export interface MicrophoneAnalyserPort {
  fftSize: number
  smoothingTimeConstant: number
  getByteTimeDomainData(samples: Uint8Array): void
}

export interface MicrophoneAudioContextPort {
  state: string
  createMediaStreamSource(stream: MicrophoneStreamPort): {
    connect(analyser: MicrophoneAnalyserPort): void
  }
  createAnalyser(): MicrophoneAnalyserPort
  close(): Promise<void>
}

export interface MicrophoneMeterRuntime {
  getUserMedia(): Promise<MicrophoneStreamPort>
  createAudioContext(): MicrophoneAudioContextPort
  requestFrame(callback: () => void): number
  cancelFrame(frame: number): void
  /** Injectable so the release envelope is deterministic under test. */
  now?(): number
}

/**
 * The meter reads 8-bit time-domain samples, so one quantisation step is already
 * 1/128 ≈ 0.0078 RMS. A gate below that treats the sampling floor itself as
 * sound, which is what makes a silent room shimmer, so the gate sits above it.
 */
const SILENCE_RMS = 0.012
/** The gate opens gradually up to here, so room noise cannot flicker the meter. */
const GATE_OPEN_RMS = 0.03
const SATURATION_RMS = 0.25
const ATTACK_TIME_CONSTANT_MS = 55
const RELEASE_TIME_CONSTANT_MS = 180
/** Below this the meter is visually flat, so it settles instead of creeping. */
const LEVEL_EPSILON = 0.002

/** Cubic ease with zero slope at both ends. */
const smoothstep = (value: number): number => {
  const clamped = Math.min(1, Math.max(0, value))
  return clamped * clamped * (3 - 2 * clamped)
}

/**
 * Maps raw RMS onto the meter with a perceptual curve, so ordinary speech uses
 * the middle of the range instead of barely lifting off the floor. The curve is
 * gentler than a pure power law near the gate: expanding hard down there is what
 * turns inaudible room noise into visible movement.
 */
export const microphoneLevelFromRms = (rms: number): number => {
  if (!Number.isFinite(rms) || rms <= SILENCE_RMS) return 0
  const span = (rms - SILENCE_RMS) / (SATURATION_RMS - SILENCE_RMS)
  const shaped = Math.pow(Math.min(1, Math.max(0, span)), 0.7)
  const gate = smoothstep((rms - SILENCE_RMS) / (GATE_OPEN_RMS - SILENCE_RMS))
  const level = shaped * gate
  return level < LEVEL_EPSILON ? 0 : level
}

/**
 * A short attack rounds off individual waveform spikes while speech still
 * registers promptly. Both directions use time constants so the response
 * looks the same regardless of how often frames arrive. It snaps to the
 * target once the remaining difference is invisible, so returning to silence
 * lands exactly flat rather than approaching it forever.
 */
export const nextMeterLevel = (previous: number, target: number, elapsedMs: number): number => {
  if (!Number.isFinite(previous)) return target
  const elapsed = Math.max(0, Math.min(elapsedMs, 1_000))
  const timeConstant = target > previous ? ATTACK_TIME_CONSTANT_MS : RELEASE_TIME_CONSTANT_MS
  const next = target + (previous - target) * Math.exp(-elapsed / timeConstant)
  return Math.abs(next - target) < LEVEL_EPSILON ? target : next
}

const IDLE_SNAPSHOT: MicrophoneMeterSnapshot = {
  state: 'idle',
  level: 0,
  error: null,
  deviceName: null
}

const microphoneNameFromStream = (stream: MicrophoneStreamPort): string | null => {
  const label = stream.getTracks()[0]?.label?.trim()
  return label ? label.slice(0, 200) : null
}

/** Owns one current mic request so stale OS prompt results cannot mutate a newer live session. */
export class MicrophoneMeterSession {
  private generation = 0
  private active = false
  private disposed = false
  private stream: MicrophoneStreamPort | null = null
  private context: MicrophoneAudioContextPort | null = null
  private frame: number | null = null
  private level = 0
  private levelSampledAt: number | null = null

  public constructor(
    private readonly runtime: MicrophoneMeterRuntime,
    private readonly publish: (snapshot: MicrophoneMeterSnapshot) => void
  ) {}

  public setActive(active: boolean): void {
    this.active = active
    if (!active) this.stop()
  }

  public stop(): void {
    this.generation += 1
    this.releaseOwnedResources()
    if (!this.disposed) this.publish(IDLE_SNAPSHOT)
  }

  public dispose(): void {
    this.disposed = true
    this.active = false
    this.generation += 1
    this.releaseOwnedResources()
  }

  public async start(): Promise<void> {
    if (!this.active || this.disposed) return
    this.generation += 1
    const requestGeneration = this.generation
    this.releaseOwnedResources()
    this.publish({ state: 'requesting', level: 0, error: null, deviceName: null })

    let acquiredStream: MicrophoneStreamPort | null = null
    let acquiredContext: MicrophoneAudioContextPort | null = null
    try {
      acquiredStream = await this.runtime.getUserMedia()
      if (!this.isCurrent(requestGeneration)) {
        this.releaseLocalResources(acquiredStream, null)
        return
      }

      // Take ownership before any fallible graph setup so catch can always release tracks.
      this.stream = acquiredStream
      acquiredContext = this.runtime.createAudioContext()
      this.context = acquiredContext
      const source = acquiredContext.createMediaStreamSource(acquiredStream)
      const analyser = acquiredContext.createAnalyser()
      // About 21 ms at 48 kHz averages several voice cycles instead of letting
      // individual waveform peaks make the whole meter jump.
      analyser.fftSize = 1024
      // smoothingTimeConstant only affects frequency-domain
      // reads, and this meter samples the time domain. Smoothing is applied above.
      analyser.smoothingTimeConstant = 0
      source.connect(analyser)
      const samples = new Uint8Array(analyser.fftSize)
      const deviceName = microphoneNameFromStream(acquiredStream)
      this.level = 0
      this.levelSampledAt = null
      this.publish({ state: 'live', level: 0, error: null, deviceName })

      const measure = (): void => {
        if (!this.isCurrent(requestGeneration)) return
        analyser.getByteTimeDomainData(samples)
        let energy = 0
        for (const sample of samples) {
          const normalized = (sample - 128) / 128
          energy += normalized * normalized
        }
        const target = microphoneLevelFromRms(Math.sqrt(energy / samples.length))
        const now = this.runtime.now?.() ?? Date.now()
        const elapsed = this.levelSampledAt === null ? 0 : now - this.levelSampledAt
        this.levelSampledAt = now
        this.level = nextMeterLevel(this.level, target, elapsed)
        this.publish({ state: 'live', level: this.level, error: null, deviceName })
        this.frame = this.runtime.requestFrame(measure)
      }
      measure()
    } catch (caught) {
      const current = this.isCurrent(requestGeneration)
      this.releaseLocalResources(acquiredStream, acquiredContext)
      if (this.stream === acquiredStream) this.stream = null
      if (this.context === acquiredContext) this.context = null
      if (!current) return
      const name =
        caught && typeof caught === 'object' && 'name' in caught ? String(caught.name) : ''
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        this.publish({
          state: 'denied',
          level: 0,
          error: `Microphone access is off. Allow ${PRODUCT_NAME} in System Settings, then come back.`,
          deviceName: null
        })
      } else {
        this.publish({
          state: 'unavailable',
          level: 0,
          error: 'A microphone could not be opened. Check the selected input and try again.',
          deviceName: null
        })
      }
    }
  }

  private isCurrent(generation: number): boolean {
    return !this.disposed && this.active && generation === this.generation
  }

  private releaseOwnedResources(): void {
    if (this.frame !== null) this.runtime.cancelFrame(this.frame)
    this.frame = null
    const stream = this.stream
    const context = this.context
    this.stream = null
    this.context = null
    this.releaseLocalResources(stream, context)
  }

  private releaseLocalResources(
    stream: MicrophoneStreamPort | null,
    context: MicrophoneAudioContextPort | null
  ): void {
    stream?.getTracks().forEach((track) => track.stop())
    if (context && context.state !== 'closed') void context.close()
  }
}
