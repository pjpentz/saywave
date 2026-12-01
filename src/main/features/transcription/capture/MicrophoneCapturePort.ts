/**
 * The one seam between a recording session and the microphone.
 *
 * Everything behind this interface runs in the main process. The native
 * implementation owns one Apple Voice Processing IO unit on the system default
 * devices, created at launch and kept initialized so a start is a device start
 * rather than a device build. The fixture implementation replays a verified WAV
 * for end-to-end launches. `CaptureService` is the only caller; the renderer
 * never sees this port and never opens the microphone for dictation.
 */

/** Audio arrives as little-endian PCM16 mono at this rate. 16 kHz when the unit allows it. */
export interface CaptureFormat {
  sampleRate: number
}

export interface MicrophoneCaptureHandlers {
  /** Consecutive PCM16 mono frames in capture order, on the main thread. */
  onAudio(pcm: Buffer): void
  /** The input device this capture started on is gone. The session must end and route to Review. */
  onInputLoss(): void
  /** The system default input changed while capturing; logged, never a stop by itself. */
  onDefaultInputChanged(): void
}

export interface MicrophoneCapturePort {
  /**
   * Creates and initializes the capture unit without starting it. Idempotent
   * and safe to call at launch once microphone permission is already granted;
   * a start on an unprepared port prepares it first.
   */
  prepare(): Promise<void>
  /** Opens the default input and begins delivering audio to `handlers`. Rejects with a sanitized error. */
  start(handlers: MicrophoneCaptureHandlers): Promise<CaptureFormat>
  /** Stops delivery. Resolves only after the last `onAudio` for this start has been delivered. */
  stop(): Promise<void>
  /** Releases the unit entirely. Used at quit. */
  dispose(): void
}

export type MicrophonePermissionStatus =
  | 'granted'
  | 'denied'
  | 'restricted'
  | 'not-determined'
  | 'unknown'

/**
 * Main-owned microphone permission, read before the device is touched so a
 * blocked microphone produces today's message and never a silent recording.
 */
export interface MicrophonePermissionPort {
  getStatus(): MicrophonePermissionStatus
  /** Shows the system prompt when the status is not yet determined. Resolves to the outcome. */
  request(): Promise<boolean>
}

/** The two finite reasons a start can fail before audio flows; they map to today's messages. */
export type CaptureStartFailureCode = 'MICROPHONE_BLOCKED' | 'CAPTURE_FAILED'
