import { randomUUID } from 'crypto'

import type { StartRecordingPayload } from '@common/ipcEvents'
import type {
  SessionStartSource,
  SessionStopAction,
  SessionTerminationReason,
  TranscriptionSessionPhase,
  TranscriptionSessionSnapshot
} from '@common/types/transcriptionSession'

export interface SessionTransitionResult {
  accepted: boolean
  sessionId?: string
  reason?: string
}

export class TranscriptionSessionService {
  private current: TranscriptionSessionSnapshot | null = null
  private currentAbortController: AbortController | null = null
  private finalizationClaimed = new Set<string>()
  private resetCounts = new Map<string, number>()

  public getPhase(): TranscriptionSessionPhase {
    return this.current?.phase ?? 'idle'
  }

  public getCurrent(): Readonly<TranscriptionSessionSnapshot> | null {
    return this.current ? { ...this.current } : null
  }

  public getSession(sessionId: string): Readonly<TranscriptionSessionSnapshot> | null {
    return this.current?.sessionId === sessionId ? { ...this.current } : null
  }

  public beginStart(source: SessionStartSource): SessionTransitionResult {
    if (this.current) {
      return {
        accepted: false,
        reason: `active-session:${this.current.phase}`,
        sessionId: this.current.sessionId
      }
    }
    const sessionId = randomUUID()
    this.currentAbortController = new AbortController()
    this.current = {
      sessionId,
      phase: 'starting',
      source,
      appInfo: null,
      editorWasFocused: false,
      stopAction: null,
      terminationReason: null,
      cancelled: false,
      startedAt: null,
      audioReleased: false,
      audioBlobClaimed: false
    }
    console.log(`[Session] ${sessionId} idle -> starting (${source})`)
    return { accepted: true, sessionId }
  }

  public setStartContext(
    sessionId: string,
    appInfo: StartRecordingPayload,
    editorWasFocused: boolean
  ): boolean {
    if (!this.isCurrentPhase(sessionId, 'starting')) return false
    this.current!.appInfo = appInfo
    this.current!.editorWasFocused = editorWasFocused
    return true
  }

  public markRecordingStarted(sessionId: string, startedAt: number): boolean {
    if (!this.isCurrentPhase(sessionId, 'starting')) return false
    this.current!.phase = 'recording'
    this.current!.startedAt = startedAt
    console.log(`[Session] ${sessionId} starting -> recording`)
    return true
  }

  public markStartFailed(sessionId: string): boolean {
    if (!this.isCurrentPhase(sessionId, 'starting')) return false
    this.current!.phase = 'message'
    console.log(`[Session] ${sessionId} starting -> message`)
    return true
  }

  public freezeStopAction(
    sessionId: string,
    stopAction: SessionStopAction,
    terminationReason: SessionTerminationReason | null = null
  ): boolean {
    if (!this.isCurrentPhase(sessionId, 'recording')) return false
    if (this.current!.stopAction !== null) return false
    this.current!.stopAction = stopAction
    this.current!.terminationReason = terminationReason
    this.current!.phase = 'processing'
    console.log(`[Session] ${sessionId} recording -> processing (${stopAction})`)
    return true
  }

  public acceptAudioBlob(sessionId: string): boolean {
    if (
      !this.isCurrentPhase(sessionId, 'processing') ||
      this.current!.stopAction === null ||
      this.current!.cancelled ||
      !this.current!.audioReleased ||
      this.current!.audioBlobClaimed
    ) {
      return false
    }
    this.current!.audioBlobClaimed = true
    return true
  }

  /**
   * Records the renderer's one-time release acknowledgement. A blob is accepted
   * only after every capture resource has been released, so duplicate or early
   * renderer events cannot start a second processing pipeline.
   */
  public acknowledgeAudioReleased(
    sessionId: string,
    tracksEnded: boolean,
    audioContextsClosed: boolean
  ): boolean {
    if (
      !this.isCurrentPhase(sessionId, 'processing') ||
      this.current!.cancelled ||
      this.current!.audioReleased ||
      !tracksEnded ||
      !audioContextsClosed
    ) {
      return false
    }
    this.current!.audioReleased = true
    return true
  }

  public cancelCurrent(): SessionTransitionResult {
    const session = this.current
    if (!session || session.phase === 'finalizing') {
      return { accepted: false, reason: session ? 'already-finalizing' : 'idle' }
    }
    session.cancelled = true
    const sessionId = session.sessionId
    this.currentAbortController?.abort()
    this.resetCurrent(sessionId, `cancelled-from-${session.phase}`)
    return { accepted: true, sessionId }
  }

  /** Returns the cancellation boundary owned by the active recording session. */
  public getAbortSignal(sessionId: string): AbortSignal | undefined {
    if (this.current?.sessionId !== sessionId) return undefined
    return this.currentAbortController?.signal
  }

  public isCurrentAndNotCancelled(sessionId: string): boolean {
    return Boolean(this.current && this.current.sessionId === sessionId && !this.current.cancelled)
  }

  public beginFinalization(sessionId: string): boolean {
    if (!this.isCurrentPhase(sessionId, 'processing') || this.current!.cancelled) return false
    if (this.finalizationClaimed.has(sessionId)) return false
    this.finalizationClaimed.add(sessionId)
    this.current!.phase = 'finalizing'
    console.log(`[Session] ${sessionId} processing -> finalizing`)
    return true
  }

  public complete(sessionId: string): boolean {
    if (!this.isCurrentPhase(sessionId, 'finalizing')) return false
    return this.resetCurrent(sessionId, 'complete')
  }

  public presentMessage(sessionId: string): boolean {
    if (!this.isCurrentPhase(sessionId, 'finalizing')) return false
    this.current!.phase = 'message'
    console.log(`[Session] ${sessionId} finalizing -> message`)
    return true
  }

  public dismissMessage(sessionId: string): boolean {
    if (!this.isCurrentPhase(sessionId, 'message')) return false
    return this.resetCurrent(sessionId, 'message-dismissed')
  }

  public failProcessing(sessionId: string): boolean {
    if (!this.isCurrentPhase(sessionId, 'processing')) return false
    return this.resetCurrent(sessionId, 'processing-failed')
  }

  public getResetCount(sessionId: string): number {
    return this.resetCounts.get(sessionId) ?? 0
  }

  private isCurrentPhase(
    sessionId: string,
    phase: Exclude<TranscriptionSessionPhase, 'idle'>
  ): boolean {
    return this.current?.sessionId === sessionId && this.current.phase === phase
  }

  private resetCurrent(sessionId: string, reason: string): boolean {
    if (this.current?.sessionId !== sessionId) return false
    this.current = null
    this.currentAbortController = null
    this.resetCounts.set(sessionId, (this.resetCounts.get(sessionId) ?? 0) + 1)
    console.log(`[Session] ${sessionId} -> idle (${reason})`)
    return true
  }
}
