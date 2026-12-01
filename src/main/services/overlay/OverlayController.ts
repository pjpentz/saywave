import { type StartRecordingPayload, type TranscriptionErrorCode } from '@common/ipcEvents'
import type { SessionStopAction } from '@common/types/transcriptionSession'

export type OverlayStartSource = 'hotkey' | 'tray'
export type OverlayStopAction = SessionStopAction

export interface OverlayStartTiming {
  hotkeyCallbackToInterceptorResolvedMs: number
  interceptorResolvedToSessionCreatedMs: number
  sessionCreatedToForegroundAppLookupStartMs: number
  hotkeyCallbackToForegroundAppLookupStartMs: number
  foregroundAppLookupMs: number
  foregroundAppLookupResolvedAtMs: number
}

export interface OverlayController {
  prepare(): void
  /**
   * Asks the capture renderer to open the microphone for a starting session
   * before the start context is known. Opening the device is the slowest start
   * stage, so it overlaps the foreground-app lookup instead of following it.
   */
  prepareCapture(sessionId: string): void
  /** Releases a prepared microphone for a session whose start will not arrive. */
  discardPreparedCapture(sessionId: string): void
  requestStart(
    payload: StartRecordingPayload,
    source: OverlayStartSource,
    sessionId?: string,
    startTiming?: OverlayStartTiming
  ): Promise<boolean>
  requestStop(action: OverlayStopAction): void
  requestCancel(): void
  /** Main-owned configured-cancel priority: close a menu before cancelling. */
  requestCloseMenu(): boolean
  requestExit(sessionId: string): Promise<{ hiddenAt: number }>
  presentMessage(
    sessionId: string,
    level: 'error' | 'warning',
    text: string,
    code?: TranscriptionErrorCode
  ): void
  dispose(): void
}
