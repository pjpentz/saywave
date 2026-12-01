import {
  TranscriptionErrorCode,
  type StartRecordingPayload,
  type StartTimingSessionContext
} from '../ipcEvents'
import type { VoiceFeatures } from '../voiceFeatures'

export type TranscriptionSessionPhase =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'processing'
  | 'finalizing'
  | 'message'

export type SessionStopAction = 'insert' | 'review'
export type SessionStartSource = 'hotkey' | 'tray'
export type SessionTerminationReason = 'microphone-disconnected'

export interface TranscriptionSessionSnapshot {
  sessionId: string
  phase: Exclude<TranscriptionSessionPhase, 'idle'>
  source: SessionStartSource
  appInfo: StartRecordingPayload
  editorWasFocused: boolean
  stopAction: SessionStopAction | null
  /** A trusted capture event that changed the otherwise user-chosen stop path. */
  terminationReason: SessionTerminationReason | null
  cancelled: boolean
  startedAt: number | null
  /** The renderer has released its capture resources for this recording. */
  audioReleased: boolean
  /** Only the first renderer audio blob may enter the processing pipeline. */
  audioBlobClaimed: boolean
}

export interface SessionStartPayload {
  sessionId: string
  appInfo: StartRecordingPayload
  startTiming?: StartTimingSessionContext
}

export interface SessionStopPayload {
  sessionId: string
}

export interface SessionCancelPayload {
  sessionId: string
}

/** Main's own capture is delivering audio; the overlay timer counts from `startedAt`. */
export interface SessionRecordingLivePayload {
  sessionId: string
  startedAt: number
}

/** One bounded level update from main's analysis of its own capture. Never audio. */
export interface SessionVoiceFeaturesPayload {
  sessionId: string
  features: VoiceFeatures
}

export interface SessionExitPayload {
  sessionId: string
}

export interface SessionMessagePayload {
  sessionId: string
  level: 'error' | 'warning'
  text: string
  /** Finite main-owned cause used only for a contextually accurate card title. */
  code?: TranscriptionErrorCode
}

export interface SessionMessageBoundsPayload {
  sessionId: string
  bounds: import('../overlayGeometry').OverlayRect | null
}

export interface SessionMessageActionPayload {
  sessionId: string
  action: 'dismiss' | 'retry'
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export const isSessionIdPayload = (value: unknown): value is { sessionId: string } =>
  isObject(value) && isBoundedIdentifier(value.sessionId)

export const isSessionMessagePayload = (value: unknown): value is SessionMessagePayload =>
  isSessionIdPayload(value) &&
  ((value as Partial<SessionMessagePayload>).level === 'error' ||
    (value as Partial<SessionMessagePayload>).level === 'warning') &&
  isBoundedString((value as Partial<SessionMessagePayload>).text, MAX_SESSION_MESSAGE_LENGTH) &&
  (value as SessionMessagePayload).text.length > 0 &&
  ((value as Partial<SessionMessagePayload>).code === undefined ||
    Object.values(TranscriptionErrorCode).includes(
      (value as Partial<SessionMessagePayload>).code as TranscriptionErrorCode
    ))

export const isSessionMessageBoundsPayload = (
  value: unknown
): value is SessionMessageBoundsPayload =>
  isSessionIdPayload(value) &&
  ((value as Partial<SessionMessageBoundsPayload>).bounds === null ||
    isSaneOverlayRect((value as Partial<SessionMessageBoundsPayload>).bounds))

export const isSessionMessageActionPayload = (
  value: unknown
): value is SessionMessageActionPayload =>
  isSessionIdPayload(value) &&
  ((value as Partial<SessionMessageActionPayload>).action === 'dismiss' ||
    (value as Partial<SessionMessageActionPayload>).action === 'retry')
import {
  isBoundedIdentifier,
  isBoundedString,
  isSaneOverlayRect,
  MAX_SESSION_MESSAGE_LENGTH
} from '../rendererPayloadValidation'
