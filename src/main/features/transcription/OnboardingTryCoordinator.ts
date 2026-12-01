import type {
  ArmOnboardingTryResult,
  ModelInstallJobSnapshot,
  OnboardingLiveProbeSnapshot,
  OnboardingTryErrorCode,
  OnboardingTryEvent,
  OnboardingTryMode,
  OnboardingTryPipelinePhase
} from '../../../common/types/onboarding'

export interface OnboardingTryReadinessPort {
  getSnapshot(): Promise<OnboardingLiveProbeSnapshot>
  getSelectedModelJob(): Promise<ModelInstallJobSnapshot | null>
}

export interface OnboardingTryWindowPort {
  isFocusedAndEligible(): boolean
}

export type ProductionRecordingStartResult =
  | { accepted: true; sessionId: string }
  | { accepted: false; code?: OnboardingTryErrorCode }

/**
 * Claims the session created synchronously by the production start boundary.
 * The identity is captured before awaiting renderer readiness so a later live
 * session can never be adopted by the onboarding Try coordinator.
 */
export const captureProductionRecordingStart = async (
  start: () => Promise<boolean>,
  getCurrentSessionId: () => string | null
): Promise<ProductionRecordingStartResult> => {
  const pending = start()
  const sessionId = getCurrentSessionId()
  const accepted = await pending
  if (!accepted || !sessionId || getCurrentSessionId() !== sessionId) {
    return { accepted: false }
  }
  return { accepted: true, sessionId }
}

export interface OnboardingTrySessionPort {
  startProductionRecording(): Promise<ProductionRecordingStartResult>
  cancelProductionSession(sessionId: string): void | Promise<void>
}

export interface OnboardingTryPublisherPort {
  publish(event: OnboardingTryEvent): void
}

export interface OnboardingTryCoordinatorOptions {
  readiness: OnboardingTryReadinessPort
  window: OnboardingTryWindowPort
  session: OnboardingTrySessionPort
  publisher: OnboardingTryPublisherPort
}

export type DisarmOnboardingTryResult =
  | { status: 'success' }
  | { status: 'error'; code: 'CANCEL_FAILED'; message: string }

const activeInstallPhases = new Set<ModelInstallJobSnapshot['phase']>([
  'queued',
  'downloading',
  'verifying',
  'installing'
])

const phaseOrder: Readonly<Record<OnboardingTryPipelinePhase, number>> = {
  starting: 0,
  listening: 1,
  transcribing: 2,
  finalizing: 3
}

const failurePresentation: Readonly<
  Record<OnboardingTryErrorCode, { message: string; retryable: boolean }>
> = {
  BACKEND_NOT_READY: {
    message: 'Speech to text is not ready yet. Finish setup, then try again.',
    retryable: false
  },
  HOTKEY_UNAVAILABLE: {
    message: 'The Start dictation shortcut is unavailable, choose another shortcut first',
    retryable: false
  },
  MICROPHONE_BLOCKED: {
    message: 'Microphone access is needed for this try. Enable it, then try again.',
    retryable: false
  },
  AUDIO_EMPTY: {
    message: 'No speech was detected, try again and speak a little louder',
    retryable: true
  },
  AUDIO_TOO_SHORT: {
    message: 'That dictation was too short, try again with a complete phrase',
    retryable: true
  },
  AUDIO_CONVERSION_FAILED: {
    message: 'The dictation could not be prepared, try dictating again',
    retryable: true
  },
  PROVIDER_AUTH: {
    message: 'The speech provider needs a valid API key before you can try it.',
    retryable: false
  },
  PROVIDER_BILLING: {
    message: 'The speech provider could not process this request because of its account status.',
    retryable: false
  },
  PROVIDER_NETWORK: {
    message: 'The speech provider could not be reached. Check your connection and try again.',
    retryable: true
  },
  PROVIDER_TIMEOUT: {
    message: 'The speech provider took too long to respond. Try again.',
    retryable: true
  },
  TRANSCRIPTION_FAILED: {
    message: 'We couldn’t turn this dictation into text, try again',
    retryable: true
  },
  MODEL_INSTALL_FAILED: {
    message: 'The selected local model is not ready. Retry its installation, then try again.',
    retryable: true
  }
}

/**
 * Claims one production session for the focused onboarding Try screen. It has
 * no renderer IPC and receives session outcomes only from trusted main-owned wiring.
 */
export class OnboardingTryCoordinator {
  private armState: 'disarmed' | 'waiting-for-model' | 'armed' = 'disarmed'
  private armedMode: OnboardingTryMode | null = null
  private lastMode: OnboardingTryMode | null = null
  private ownedSessionId: string | null = null
  private ownedMode: OnboardingTryMode | null = null
  private ownedPipelinePhase: OnboardingTryPipelinePhase | null = null
  private startPending = false
  private armRevision = 0

  public constructor(private readonly options: OnboardingTryCoordinatorOptions) {}

  public get mode(): OnboardingTryMode | null {
    return this.ownedMode ?? this.armedMode
  }

  public ownsSession(sessionId: string): boolean {
    return this.ownedSessionId === sessionId
  }

  public async arm(mode: OnboardingTryMode): Promise<ArmOnboardingTryResult> {
    if (this.startPending) {
      if (this.armedMode === mode) return { status: 'armed', mode }
      return this.armError(
        'BACKEND_NOT_READY',
        'Wait for the current Try dictation to start before changing modes'
      )
    }
    if (this.ownedSessionId) {
      if (this.armedMode === mode) return { status: 'armed', mode }
      return this.armError(
        'BACKEND_NOT_READY',
        'Finish or cancel the current Try dictation before changing modes'
      )
    }
    this.lastMode = mode

    let snapshot: OnboardingLiveProbeSnapshot
    try {
      snapshot = await this.options.readiness.getSnapshot()
    } catch {
      return this.disarmWithArmError('BACKEND_NOT_READY')
    }

    if (!snapshot.hotkeys.startUsable) {
      return this.disarmWithArmError('HOTKEY_UNAVAILABLE')
    }
    if (snapshot.transcription.usableNow) {
      this.setArmState('armed', mode)
      return { status: 'armed', mode }
    }

    let job: ModelInstallJobSnapshot | null = null
    try {
      job = await this.options.readiness.getSelectedModelJob()
    } catch {
      return this.disarmWithArmError('BACKEND_NOT_READY')
    }
    if (job?.selected && activeInstallPhases.has(job.phase)) {
      this.setArmState('waiting-for-model', mode, job)
      return { status: 'waiting-for-model', mode, job }
    }

    this.disarmState()
    if (job?.selected && (job.phase === 'failed' || job.phase === 'interrupted')) {
      this.publishFailure(null, 'MODEL_INSTALL_FAILED')
    }
    return this.armError('BACKEND_NOT_READY')
  }

  public async refreshWaitingForModel(): Promise<ArmOnboardingTryResult | null> {
    if (this.armState !== 'waiting-for-model' || !this.armedMode) return null
    return await this.arm(this.armedMode)
  }

  public async retry(): Promise<ArmOnboardingTryResult> {
    if (!this.lastMode) return this.armError('BACKEND_NOT_READY')
    return await this.arm(this.lastMode)
  }

  /** Called only by the trusted global-hotkey route, never by renderer IPC. */
  public async startIfEligible(): Promise<boolean> {
    if (
      this.armState !== 'armed' ||
      !this.armedMode ||
      this.ownedSessionId ||
      this.startPending ||
      !this.isEligible()
    ) {
      return false
    }

    const revision = this.armRevision
    this.startPending = true
    let result: ProductionRecordingStartResult
    try {
      result = await this.options.session.startProductionRecording()
    } catch {
      result = { accepted: false }
    }
    this.startPending = false

    const stillEligible =
      revision === this.armRevision &&
      this.armState === 'armed' &&
      this.armedMode !== null &&
      this.ownedSessionId === null &&
      this.isEligible()
    if (!result.accepted) {
      if (!stillEligible) return false
      this.publishFailure(null, result.code ?? 'TRANSCRIPTION_FAILED')
      return false
    }
    if (!this.isSessionId(result.sessionId)) {
      if (!stillEligible) return false
      this.publishFailure(null, 'TRANSCRIPTION_FAILED')
      return false
    }
    if (!stillEligible) {
      await this.cancelOrphanedStart(result.sessionId)
      return false
    }

    this.ownedSessionId = result.sessionId
    this.ownedMode = this.armedMode
    this.ownedPipelinePhase = 'starting'
    this.publish({
      type: 'pipeline-phase',
      sessionId: result.sessionId,
      phase: 'starting'
    })
    return true
  }

  public recordingStarted(sessionId: string): void {
    this.advancePipeline(sessionId, 'listening')
  }

  public transcribing(sessionId: string): void {
    this.advancePipeline(sessionId, 'transcribing')
  }

  public finalizing(sessionId: string): void {
    this.advancePipeline(sessionId, 'finalizing')
  }

  public succeeded(sessionId: string, text: string): void {
    if (!this.ownsSession(sessionId) || !this.ownedMode) return
    const mode = this.ownedMode
    this.releaseOwnedSession()
    // The transcript exists only in this targeted event call. It is never retained.
    this.publish({ type: 'succeeded', sessionId, mode, text })
  }

  public failed(sessionId: string, code: OnboardingTryErrorCode): void {
    if (!this.ownsSession(sessionId)) return
    this.releaseOwnedSession()
    this.publishFailure(sessionId, code)
  }

  public cancelled(sessionId: string): void {
    if (!this.ownsSession(sessionId)) return
    this.releaseOwnedSession()
    this.publish({ type: 'cancelled', sessionId })
  }

  /**
   * Returns the onboarding surface to its armed state when a trusted capture
   * failure transfers the recovered text to the ordinary Review window.
   */
  public releasedForRecoveredReview(sessionId: string): void {
    if (!this.ownsSession(sessionId)) return
    this.releaseOwnedSession()
    this.publish({ type: 'cancelled', sessionId })
  }

  public async disarm(): Promise<DisarmOnboardingTryResult> {
    const sessionId = this.ownedSessionId
    this.armRevision += 1
    this.disarmState()
    if (!sessionId) return { status: 'success' }
    try {
      await this.options.session.cancelProductionSession(sessionId)
      // Production cancellation synchronously publishes through cancelled().
      // Only synthesize the terminal event when that callback did not release
      // this session, so the renderer observes exactly one cancellation.
      if (this.ownedSessionId === sessionId) {
        this.releaseOwnedSession()
        this.publish({ type: 'cancelled', sessionId })
      }
      return { status: 'success' }
    } catch {
      return {
        status: 'error',
        code: 'CANCEL_FAILED',
        message: 'Couldn’t cancel the practice dictation'
      }
    }
  }

  public async windowClosed(): Promise<DisarmOnboardingTryResult> {
    return await this.disarm()
  }

  public async done(): Promise<DisarmOnboardingTryResult> {
    return await this.disarm()
  }

  private advancePipeline(sessionId: string, phase: OnboardingTryPipelinePhase): void {
    if (!this.ownsSession(sessionId) || !this.ownedPipelinePhase) return
    if (phaseOrder[phase] <= phaseOrder[this.ownedPipelinePhase]) return
    this.ownedPipelinePhase = phase
    this.publish({ type: 'pipeline-phase', sessionId, phase })
  }

  private setArmState(
    state: 'waiting-for-model' | 'armed',
    mode: OnboardingTryMode,
    job?: ModelInstallJobSnapshot
  ): void {
    this.armRevision += 1
    this.armState = state
    this.armedMode = mode
    this.publish({ type: 'arm-changed', state, mode, ...(job ? { job } : {}) })
  }

  private disarmState(): void {
    const previousMode = this.armedMode
    const changed = this.armState !== 'disarmed' || this.armedMode !== null
    this.armState = 'disarmed'
    this.armedMode = null
    if (changed && previousMode) {
      this.publish({
        type: 'arm-changed',
        state: 'disarmed',
        mode: previousMode
      })
    }
  }

  private releaseOwnedSession(): void {
    this.ownedSessionId = null
    this.ownedMode = null
    this.ownedPipelinePhase = null
  }

  private disarmWithArmError(
    code: 'BACKEND_NOT_READY' | 'HOTKEY_UNAVAILABLE'
  ): ArmOnboardingTryResult {
    this.disarmState()
    return this.armError(code)
  }

  private armError(
    code: 'BACKEND_NOT_READY' | 'HOTKEY_UNAVAILABLE',
    message = failurePresentation[code].message
  ): ArmOnboardingTryResult {
    return { status: 'error', code, message }
  }

  private publishFailure(sessionId: string | null, code: OnboardingTryErrorCode): void {
    const presentation = failurePresentation[code]
    this.publish({
      type: 'failed',
      sessionId,
      code,
      message: presentation.message,
      retryable: presentation.retryable
    })
  }

  private async cancelOrphanedStart(sessionId: string): Promise<void> {
    try {
      await this.options.session.cancelProductionSession(sessionId)
    } catch {
      // The trusted production session layer owns any further teardown recovery.
    }
  }

  private publish(event: OnboardingTryEvent): void {
    try {
      this.options.publisher.publish(event)
    } catch {
      // A closing onboarding target must not destabilize the production session.
    }
  }

  private isEligible(): boolean {
    try {
      return this.options.window.isFocusedAndEligible()
    } catch {
      return false
    }
  }

  private isSessionId(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= 128
  }
}
