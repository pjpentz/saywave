import { VoiceFeatureAnalyzer, type VoiceFeatures } from '@common/voiceFeatures'

import { MAX_SESSION_AUDIO_BLOB_BYTES } from '../AudioSessionFiles'
import type {
  CaptureStartFailureCode,
  MicrophoneCaptureHandlers,
  MicrophoneCapturePort,
  MicrophonePermissionPort
} from './MicrophoneCapturePort'
import { createPcm16MonoWav } from './Pcm16Wav'
import { PcmSpectrumAnalyser } from './PcmSpectrumAnalyser'

export interface CaptureStartLive {
  status: 'live'
  /** Epoch milliseconds; the overlay timer and recording limit count from here. */
  startedAt: number
  sampleRate: number
}

export interface CaptureStartFailed {
  status: 'failed'
  code: CaptureStartFailureCode
}

/** The session was cancelled while the device was opening; it has been released again. */
export interface CaptureStartCancelled {
  status: 'cancelled'
}

export type CaptureStartResult = CaptureStartLive | CaptureStartFailed | CaptureStartCancelled

export interface CaptureStopResult {
  /** PCM16 mono WAV at the capture rate, in the shape the session pipeline already accepts. */
  wav: Buffer
  audioBytes: number
  inputLost: boolean
}

export interface CaptureServicePorts {
  microphone: MicrophoneCapturePort
  permission: MicrophonePermissionPort
  /** Epoch clock for the start instant. */
  now?: () => number
  /** Monotonic clock for level cadence. */
  monotonicNow?: () => number
  /** Audio kept in memory before the pipeline's own size check refuses the take. */
  maxAudioBytes?: number
  /** Minimum spacing between two level updates, one animation frame by default. */
  featureIntervalMs?: number
}

interface ActiveCapture {
  sessionId: string
  sampleRate: number
  chunks: Buffer[]
  audioBytes: number
  spectrum: PcmSpectrumAnalyser | null
  analyzer: VoiceFeatureAnalyzer
  lastFeatureAt: number | null
  inputLost: boolean
  stopping: Promise<CaptureStopResult> | null
}

const DEFAULT_FEATURE_INTERVAL_MS = 1000 / 60

/**
 * One recording at a time, entirely in main: permission, device start, audio
 * buffering, level analysis for the overlay, and the WAV handed to processing.
 * Session policy stays with the caller; this service only reports what happened.
 */
export class CaptureService {
  private active: ActiveCapture | null = null
  private pendingStart: string | null = null
  private disposed = false
  private readonly cancelledStarts = new Set<string>()
  private readonly inputLossListeners = new Set<(sessionId: string) => void>()
  private readonly featureListeners = new Set<
    (sessionId: string, features: VoiceFeatures) => void
  >()
  private readonly now: () => number
  private readonly monotonicNow: () => number
  private readonly maxAudioBytes: number
  private readonly featureIntervalMs: number

  public constructor(private readonly ports: CaptureServicePorts) {
    this.now = ports.now ?? (() => Date.now())
    this.monotonicNow = ports.monotonicNow ?? (() => performance.now())
    this.maxAudioBytes = ports.maxAudioBytes ?? MAX_SESSION_AUDIO_BLOB_BYTES
    this.featureIntervalMs = ports.featureIntervalMs ?? DEFAULT_FEATURE_INTERVAL_MS
  }

  /** Builds the capture unit at launch so the first start pays no device build. Never prompts. */
  public warmUp(): void {
    if (this.disposed || this.ports.permission.getStatus() !== 'granted') return
    this.ports.microphone.prepare().catch(() => {
      console.warn('[Capture] The microphone unit could not be prepared at launch')
    })
  }

  public async start(sessionId: string): Promise<CaptureStartResult> {
    if (this.disposed || this.active || this.pendingStart) {
      return { status: 'failed', code: 'CAPTURE_FAILED' }
    }
    this.pendingStart = sessionId
    try {
      let permission = this.ports.permission.getStatus()
      if (permission === 'not-determined') {
        permission = (await this.ports.permission.request()) ? 'granted' : 'denied'
      }
      if (this.cancelledStarts.has(sessionId)) return { status: 'cancelled' }
      if (permission === 'denied' || permission === 'restricted') {
        return { status: 'failed', code: 'MICROPHONE_BLOCKED' }
      }

      const capture: ActiveCapture = {
        sessionId,
        sampleRate: 0,
        chunks: [],
        audioBytes: 0,
        spectrum: null,
        analyzer: new VoiceFeatureAnalyzer(),
        lastFeatureAt: null,
        inputLost: false,
        stopping: null
      }
      // Registered before the device opens: the first buffers can precede the start callback.
      this.active = capture
      let sampleRate: number
      try {
        sampleRate = (await this.ports.microphone.start(this.handlersFor(capture))).sampleRate
      } catch {
        this.active = null
        console.warn('[Capture] The microphone could not be started')
        return { status: 'failed', code: 'CAPTURE_FAILED' }
      }
      capture.sampleRate = sampleRate
      capture.spectrum = new PcmSpectrumAnalyser(sampleRate)
      if (this.disposed) {
        // The port's own disposal, queued behind this start, releases the device.
        this.active = null
        return { status: 'cancelled' }
      }
      if (this.cancelledStarts.has(sessionId)) {
        await this.releaseActive(capture).catch(() => {
          console.warn('[Capture] The microphone could not be released after a cancelled start')
        })
        return { status: 'cancelled' }
      }
      return { status: 'live', startedAt: this.now(), sampleRate }
    } finally {
      this.pendingStart = null
      this.cancelledStarts.delete(sessionId)
    }
  }

  /**
   * Stops the device and resolves with the take once every buffer has been
   * delivered. Rejects when the device could not be confirmed stopped; the take
   * is then discarded rather than handed over as if it had been released.
   */
  public stop(sessionId: string): Promise<CaptureStopResult> | null {
    const capture = this.active
    if (!capture || capture.sessionId !== sessionId) return null
    if (!capture.stopping) {
      capture.stopping = this.releaseActive(capture).then(() => ({
        wav: createPcm16MonoWav(capture.chunks, capture.sampleRate),
        audioBytes: capture.audioBytes,
        inputLost: capture.inputLost
      }))
    }
    return capture.stopping
  }

  /** Releases the device for this session and discards its audio, including a start still opening. */
  public async cancel(sessionId: string): Promise<void> {
    if (this.pendingStart === sessionId) {
      this.cancelledStarts.add(sessionId)
      return
    }
    const stopping = this.stop(sessionId)
    if (stopping) {
      await stopping.catch(() => {
        console.warn('[Capture] The microphone could not be released after a cancel')
      })
    }
  }

  public onInputLoss(listener: (sessionId: string) => void): () => void {
    this.inputLossListeners.add(listener)
    return () => this.inputLossListeners.delete(listener)
  }

  public onVoiceFeatures(
    listener: (sessionId: string, features: VoiceFeatures) => void
  ): () => void {
    this.featureListeners.add(listener)
    return () => this.featureListeners.delete(listener)
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.inputLossListeners.clear()
    this.featureListeners.clear()
    this.active = null
    this.ports.microphone.dispose()
  }

  private async releaseActive(capture: ActiveCapture): Promise<void> {
    try {
      await this.ports.microphone.stop()
    } finally {
      if (this.active === capture) this.active = null
    }
  }

  private handlersFor(capture: ActiveCapture): MicrophoneCaptureHandlers {
    return {
      onAudio: (pcm) => {
        if (this.active !== capture) return
        // Keep at most one buffer past the budget so the pipeline's existing
        // oversized check, not this service, is what turns a marathon into an error.
        if (capture.audioBytes <= this.maxAudioBytes) {
          capture.chunks.push(pcm)
          capture.audioBytes += pcm.length
        }
        this.analyse(capture, pcm)
      },
      onInputLoss: () => {
        if (this.active !== capture || capture.inputLost || capture.stopping) return
        capture.inputLost = true
        for (const listener of this.inputLossListeners) listener(capture.sessionId)
      },
      onDefaultInputChanged: () => {
        if (this.active === capture) {
          console.log('[Capture] Default input device changed during a recording')
        }
      }
    }
  }

  private analyse(capture: ActiveCapture, pcm: Buffer): void {
    if (!capture.spectrum || capture.stopping || this.featureListeners.size === 0) return
    capture.spectrum.push(pcm)
    const at = this.monotonicNow()
    if (capture.lastFeatureAt !== null && at - capture.lastFeatureAt < this.featureIntervalMs)
      return
    const delta =
      capture.lastFeatureAt === null
        ? DEFAULT_FEATURE_INTERVAL_MS / 1000
        : (at - capture.lastFeatureAt) / 1000
    capture.lastFeatureAt = at
    const { timeDomain, frequencyDomain } = capture.spectrum.analyse()
    const features = capture.analyzer.analyze(
      timeDomain,
      frequencyDomain,
      capture.sampleRate,
      delta
    )
    for (const listener of this.featureListeners) listener(capture.sessionId, features)
  }
}
