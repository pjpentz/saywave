import { EventEmitter } from 'events'

import type { StartRecordingPayload } from '../../common/ipcEvents'
import { PRODUCT_NAME } from '../../common/product'
import { formatAcceleratorLabel } from '../../common/shortcutCapture'
import type {
  OnboardingHotkeyProbe,
  RebindStartHotkeyErrorCode,
  RebindStartHotkeyResult
} from '../../common/types/onboarding'
import {
  DEFAULT_SHORTCUT_VALUES,
  type ShortcutAction,
  type ShortcutBindingSnapshot,
  type ShortcutMutationErrorCode,
  type ShortcutMutationResult,
  type ShortcutRegistrationState,
  type ShortcutSnapshot,
  type ShortcutSuspensionResult,
  type ShortcutValues
} from '../../common/types/shortcuts'
import type { SettingsService } from '../features/settings/SettingsService'
import {
  isValidHotkeyAccelerator,
  normalizeHotkeyAccelerator
} from '../../common/shortcutAccelerator'
import type { TranscriptionSessionService } from '../features/transcription/TranscriptionSessionService'
import type { AppDetectorService } from './AppDetectorService'
import type { WindowManager } from './WindowManager'
import type {
  OverlayController,
  OverlayStartSource,
  OverlayStartTiming
} from './overlay/OverlayController'

export interface GlobalShortcutPort {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
}

export interface StartInterceptor {
  /** Synchronous so the common start path never yields the event loop before real work begins. */
  isEligible(): boolean
  intercept(): Promise<boolean>
}

export interface HotkeyTimerPort {
  setTimeout(callback: () => void, milliseconds: number): ReturnType<typeof setTimeout>
  clearTimeout(timeout: ReturnType<typeof setTimeout>): void
}

interface ShortcutRegistration {
  accelerator: string
  unregister: () => void
}

interface RegistrationAttempt {
  state: Extract<ShortcutRegistrationState, 'registered' | 'conflict' | 'unavailable'>
  registration?: ShortcutRegistration
}

const systemTimer: HotkeyTimerPort = { setTimeout, clearTimeout }
const monotonicNow = (): number => performance.timeOrigin + performance.now()
const recordingActions = ['stop-insert', 'stop-review', 'cancel'] as const

/**
 * A capture suspension is main-owned rather than renderer-owned so a crashed or
 * hung Settings window cannot leave the app permanently without hotkeys. The
 * window is generous because it bounds a human keypress, not a machine step.
 */
export const SHORTCUT_CAPTURE_SUSPENSION_TIMEOUT_MS = 60_000

/**
 * Owns the authoritative shortcut snapshot and the complete idle/recording
 * registration lifecycle. The renderer never registers or persists a binding.
 */
export class HotkeyService extends EventEmitter {
  private startRegistration: ShortcutRegistration | null = null
  private startRegistrationState: ShortcutRegistrationState = 'inactive'
  private recordingScopeActive = false
  private activeScopeSessionId: string | null = null
  private scopeGeneration = 0
  private readonly scopedRegistrations = new Map<
    (typeof recordingActions)[number],
    ShortcutRegistration
  >()
  private readonly scopedRegistrationStates = new Map<
    (typeof recordingActions)[number],
    ShortcutRegistrationState
  >()
  private startInterceptor: StartInterceptor | null = null
  // Deliberately not `scopeGeneration`: that counter is bumped by every
  // `clearRecordingScope`, so ordinary recording churn would silently
  // invalidate a live capture suspension.
  private suspensionToken: number | null = null
  private nextSuspensionToken = 1
  private suspensionExpiry: ReturnType<typeof setTimeout> | null = null
  private pendingHotkeyCallbackAtMs: number | null = null
  private pendingInterceptorResolvedAtMs: number | null = null

  public constructor(
    private readonly windowManager: WindowManager,
    private readonly settingsService: SettingsService,
    private readonly appDetectorService: AppDetectorService,
    private readonly overlayController: OverlayController,
    private readonly sessionService: TranscriptionSessionService,
    private readonly globalShortcutPort: GlobalShortcutPort,
    private readonly timer: HotkeyTimerPort = systemTimer,
    private readonly timingNow: () => number = monotonicNow
  ) {
    super()
    this.loadAndRegisterHotkeys()
  }

  /** Re-reads settings and restores the one idle-safe global Start binding. */
  public loadAndRegisterHotkeys(): void {
    this.clearRecordingScope()
    this.startRegistration?.unregister()
    this.startRegistration = null
    this.startRegistrationState = 'inactive'
    this.registerIdleStart()
    this.emitProbeChanged()
  }

  /** Main-owned four-action state for Settings, onboarding, and broadcasts. */
  public getShortcutSnapshot(): ShortcutSnapshot {
    const values = this.currentValues()
    const suspended = this.suspensionToken !== null
    return {
      // A live recording outranks a capture suspension: the suspension is
      // force-released the moment a session takes the scope.
      phase: this.recordingScopeActive ? 'session-live' : suspended ? 'capture-suspended' : 'idle',
      bindings: [
        this.binding(
          'start',
          values.start,
          'global',
          suspended ? 'inactive' : this.startRegistrationState
        ),
        this.binding(
          'stop-insert',
          values.stopInsert,
          'recording',
          this.recordingRegistrationState('stop-insert')
        ),
        this.binding(
          'stop-review',
          values.stopReview,
          'recording',
          this.recordingRegistrationState('stop-review')
        ),
        this.binding(
          'cancel',
          values.cancel,
          'recording',
          this.recordingRegistrationState('cancel')
        )
      ],
      startUsable:
        !this.recordingScopeActive && !suspended && this.startRegistrationState === 'registered'
    }
  }

  /**
   * Releases every global binding while the Settings capture box is focused.
   * Electron delivers a registered accelerator regardless of focus and the
   * renderer never sees the key, so `preventDefault` cannot stop the current
   * Start binding from starting a recording behind the editor.
   *
   * Settings is the only caller: the IPC pair is full-app-authorized and
   * onboarding is a different sender. Onboarding needs no suspension because its
   * rebind control renders only when `isStartShortcutBlocked` is true, so there
   * is no live binding to shadow.
   */
  public suspendShortcutsForCapture(): ShortcutSuspensionResult {
    if (this.suspensionToken !== null) {
      // Idempotent: minting a new token would orphan the caller holding the old
      // one and leave its resume permanently inert.
      this.armSuspensionExpiry()
      return {
        status: 'suspended',
        token: this.suspensionToken,
        snapshot: this.getShortcutSnapshot()
      }
    }
    // Stricter than the edit refusal: between `beginStart` and `recording` the
    // phase is `starting`, and a suspension granted there would be immediately
    // followed by three scoped bindings arming under a focused capture box.
    if (this.sessionService.getPhase() !== 'idle' || this.recordingScopeActive) {
      return {
        status: 'error',
        code: 'ACTIVE_RECORDING',
        message: this.mutationErrorMessage('ACTIVE_RECORDING'),
        snapshot: this.getShortcutSnapshot()
      }
    }

    this.suspensionToken = this.nextSuspensionToken
    this.nextSuspensionToken += 1
    this.startRegistration?.unregister()
    this.startRegistration = null
    this.startRegistrationState = 'inactive'
    this.armSuspensionExpiry()
    this.emitProbeChanged()
    return {
      status: 'suspended',
      token: this.suspensionToken,
      snapshot: this.getShortcutSnapshot()
    }
  }

  /**
   * Re-arms Start for the matching suspension only. A stale resume from an
   * earlier capture, or a resume with no suspension live, is inert and simply
   * reports the current snapshot.
   */
  public resumeShortcutsAfterCapture(token: number): ShortcutSnapshot {
    if (this.suspensionToken === null || this.suspensionToken !== token) {
      return this.getShortcutSnapshot()
    }
    this.clearSuspension()
    // Re-probe rather than restoring a remembered state: another application
    // may have claimed the accelerator while it was released.
    this.registerIdleStart()
    this.emitProbeChanged()
    return this.getShortcutSnapshot()
  }

  /** Compatibility name retained for existing onboarding consumers. */
  public getOnboardingHotkeyProbe(): OnboardingHotkeyProbe {
    return this.getShortcutSnapshot()
  }

  public onHotkeyProbeChanged(listener: (probe: ShortcutSnapshot) => void): () => void {
    this.on('registration-changed', listener)
    return () => this.off('registration-changed', listener)
  }

  /** Updates exactly one action, with OS registration checked before persistence. */
  public updateShortcut(action: ShortcutAction, accelerator: string): ShortcutMutationResult {
    if (this.recordingScopeActive || this.isCurrentlyRecording()) {
      return this.mutationError('ACTIVE_RECORDING')
    }

    const candidate = normalizeHotkeyAccelerator(accelerator)
    const validationError = this.validateAccelerator(action, candidate)
    if (validationError) return this.mutationError(validationError)

    const previous = this.currentValues()
    const next: ShortcutValues = { ...previous, [this.valueKeyForAction(action)]: candidate }
    // Settings presents one toggle row, so a Start edit owns Stop & Insert too.
    if (action === 'start') next.stopInsert = candidate
    const conflict = this.validateShortcutSet(next)
    if (conflict) return this.mutationError(conflict)
    if (this.sameValues(previous, next) && action === 'start') {
      if (this.startRegistration) return { status: 'success', snapshot: this.getShortcutSnapshot() }
      const attempt = this.tryRegister(candidate, this.handleStart)
      if (!attempt.registration) return this.mutationError(this.registrationError(attempt.state))
      this.startRegistration = attempt.registration
      this.startRegistrationState = 'registered'
      this.releaseSuspensionAfterMutation()
      this.emitProbeChanged()
      return { status: 'success', snapshot: this.getShortcutSnapshot() }
    }
    if (this.sameValues(previous, next)) {
      // Persists nothing, but it is still a successful save, and the invariant
      // is uniform: no `status: 'success'` return leaves Start suspended.
      if (this.releaseSuspensionAfterMutation()) this.emitProbeChanged()
      return { status: 'success', snapshot: this.getShortcutSnapshot() }
    }

    return this.commitShortcutValues(previous, next)
  }

  /** Restores the complete four-action default set through the same mutation boundary. */
  public resetShortcuts(): ShortcutMutationResult {
    if (this.recordingScopeActive || this.isCurrentlyRecording()) {
      return this.mutationError('ACTIVE_RECORDING')
    }

    const previous = this.currentValues()
    const next = { ...DEFAULT_SHORTCUT_VALUES }
    if (this.sameValues(previous, next)) {
      // Reset stays clickable mid-capture: Settings disables it only on
      // `session-live`. Pressing it while already on the defaults lands here.
      if (this.releaseSuspensionAfterMutation()) this.emitProbeChanged()
      return { status: 'success', snapshot: this.getShortcutSnapshot() }
    }
    return this.commitShortcutValues(previous, next)
  }

  /**
   * Onboarding captures Start only. It deliberately delegates to the same
   * authoritative mutation path as the Settings four-action editor.
   */
  public rebindOnboardingStartHotkey(accelerator: string): RebindStartHotkeyResult {
    const result = this.updateShortcut('start', accelerator)
    if (result.status === 'success') return { status: 'success', hotkeys: result.snapshot }

    const code = this.toRebindErrorCode(result.code)
    return { status: 'error', code, message: result.message, hotkeys: result.snapshot }
  }

  /**
   * Swap idle Start for the three recording actions only after a session is
   * known to be recording. Every callback captures a generation and session id
   * so an old callback cannot mutate a later registration scope.
   */
  public activateRecordingScopedHotkeys(sessionId?: string): boolean {
    const currentSession = this.sessionService.getCurrent()
    if (
      !currentSession ||
      currentSession.phase !== 'recording' ||
      (sessionId !== undefined && currentSession.sessionId !== sessionId)
    ) {
      return false
    }
    // Recording wins. Released here, after the session is known to be real, so a
    // rejected activation cannot strip a live suspension without re-arming
    // Start. A suspension can never outlive the session that overtook it.
    this.clearSuspension()
    if (this.recordingScopeActive && this.activeScopeSessionId === currentSession.sessionId)
      return true

    this.clearRecordingScope()
    this.startRegistration?.unregister()
    this.startRegistration = null
    this.startRegistrationState = 'inactive'
    this.recordingScopeActive = true
    this.activeScopeSessionId = currentSession.sessionId
    const generation = ++this.scopeGeneration

    this.registerScopedAction('stop-insert', currentSession.sessionId, generation)
    this.registerScopedAction('stop-review', currentSession.sessionId, generation)
    this.registerScopedAction('cancel', currentSession.sessionId, generation)
    if (recordingActions.some((action) => !this.scopedRegistrations.has(action))) {
      this.clearRecordingScope()
      this.registerIdleStart()
      this.emitProbeChanged()
      return false
    }
    this.emitProbeChanged()
    this.emit('recording-started')
    return true
  }

  /** Coordinator seam for every terminal, close, dismissal, and teardown path. */
  public deactivateRecordingScopedHotkeys(): void {
    const hadScope = this.recordingScopeActive || this.scopedRegistrations.size > 0
    this.clearRecordingScope()
    this.registerIdleStart()
    if (hadScope) this.emitProbeChanged()
  }

  public async requestStart(
    source: OverlayStartSource,
    options: { skipActiveAppDetection?: boolean } = {}
  ): Promise<boolean> {
    const hotkeyCallbackAtMs =
      source === 'hotkey' ? (this.pendingHotkeyCallbackAtMs ?? this.timingNow()) : null
    const interceptorResolvedAtMs =
      source === 'hotkey' ? (this.pendingInterceptorResolvedAtMs ?? hotkeyCallbackAtMs) : null
    const started = this.sessionService.beginStart(source)
    if (!started.accepted || !started.sessionId) {
      console.log(`[Session] Rejected ${source} start: ${started.reason}`)
      return false
    }
    const sessionCreatedAtMs = this.timingNow()
    const sessionId = started.sessionId
    try {
      // Open the microphone now so the roughly one-second device start overlaps
      // the foreground-app lookup and overlay presentation instead of following them.
      this.overlayController.prepareCapture(sessionId)
      const editorWasFocused = this.windowManager.isEditorWindowFocusedAndVisible()
      const foregroundAppLookupStartedAtMs = this.timingNow()
      const currentApp = options.skipActiveAppDetection
        ? null
        : await this.detectActiveAppWithTimeout()
      const foregroundAppLookupResolvedAtMs = this.timingNow()
      const startPayload: StartRecordingPayload = currentApp
        ? {
            appName: currentApp.appName,
            bundleId: currentApp.bundleId,
            iconPath: currentApp.iconPath
          }
        : null

      this.sessionService.setStartContext(sessionId, startPayload, editorWasFocused)
      const startTiming: OverlayStartTiming | undefined =
        hotkeyCallbackAtMs === null || interceptorResolvedAtMs === null
          ? undefined
          : {
              hotkeyCallbackToInterceptorResolvedMs: interceptorResolvedAtMs - hotkeyCallbackAtMs,
              interceptorResolvedToSessionCreatedMs: sessionCreatedAtMs - interceptorResolvedAtMs,
              sessionCreatedToForegroundAppLookupStartMs:
                foregroundAppLookupStartedAtMs - sessionCreatedAtMs,
              hotkeyCallbackToForegroundAppLookupStartMs:
                foregroundAppLookupStartedAtMs - hotkeyCallbackAtMs,
              foregroundAppLookupMs:
                foregroundAppLookupResolvedAtMs - foregroundAppLookupStartedAtMs,
              foregroundAppLookupResolvedAtMs
            }
      const accepted = await this.overlayController.requestStart(
        startPayload,
        source,
        sessionId,
        startTiming
      )
      if (!accepted) {
        this.sessionService.markStartFailed(sessionId)
        this.overlayController.discardPreparedCapture(sessionId)
        this.deactivateRecordingScopedHotkeys()
      }
      return accepted
    } catch {
      this.sessionService.markStartFailed(sessionId)
      this.overlayController.discardPreparedCapture(sessionId)
      this.deactivateRecordingScopedHotkeys()
      console.error(`[HotkeyService] Failed to start from ${source}`)
      return false
    }
  }

  public isCurrentlyRecording(): boolean {
    return this.sessionService.getPhase() === 'recording'
  }

  public unregisterAllHotkeys(): void {
    // Clear first, or the pending expiry fires against a torn-down service.
    this.clearSuspension()
    this.clearRecordingScope()
    this.startRegistration?.unregister()
    this.startRegistration = null
    this.startRegistrationState = 'inactive'
  }

  public dispose(): void {
    this.unregisterAllHotkeys()
    this.removeAllListeners()
  }

  public async startRecordingFromTray(): Promise<boolean> {
    return this.requestStart('tray')
  }

  public setStartInterceptor(interceptor: StartInterceptor | null): void {
    this.startInterceptor = interceptor
  }

  private commitShortcutValues(
    previous: ShortcutValues,
    next: ShortcutValues
  ): ShortcutMutationResult {
    const probes = this.probeNewRegistrations(previous, next)
    if ('error' in probes) return this.mutationError(probes.error)

    try {
      this.settingsService.saveShortcutValues(next)
    } catch {
      for (const probe of probes.registrations) probe.unregister()
      return this.mutationError('PERSISTENCE_FAILED')
    }

    const startChanged = previous.start !== next.start
    if (startChanged) {
      const replacement = probes.startRegistration
      const oldRegistration = this.startRegistration
      this.startRegistration = replacement ?? null
      this.startRegistrationState = replacement ? 'registered' : 'inactive'
      oldRegistration?.unregister()
    }
    for (const probe of probes.registrations) {
      if (probe !== probes.startRegistration) probe.unregister()
    }

    this.releaseSuspensionAfterMutation()
    this.emitProbeChanged()
    return { status: 'success', snapshot: this.getShortcutSnapshot() }
  }

  /**
   * Probes every changed binding without altering the active idle registration.
   * Start's successful probe becomes the live replacement after persistence;
   * scoped probes are immediately released once persistence succeeds.
   */
  private probeNewRegistrations(
    previous: ShortcutValues,
    next: ShortcutValues
  ):
    | { registrations: ShortcutRegistration[]; startRegistration?: ShortcutRegistration }
    | { error: 'REGISTRATION_CONFLICT' | 'REGISTRATION_UNAVAILABLE' } {
    const registrations: ShortcutRegistration[] = []
    let startRegistration: ShortcutRegistration | undefined
    const probe = (accelerator: string, callback: () => void): RegistrationAttempt =>
      this.tryRegister(accelerator, callback)

    if (previous.start !== next.start) {
      const attempt = probe(next.start, this.handleStart)
      if (!attempt.registration) return { error: this.registrationError(attempt.state) }
      startRegistration = attempt.registration
      registrations.push(attempt.registration)
    }

    for (const action of recordingActions) {
      const key = this.valueKeyForAction(action)
      if (previous[key] === next[key]) continue
      // Start and Stop & Insert intentionally share an accelerator. The idle
      // Start registration is already the only registration needed to verify it.
      if (action === 'stop-insert' && next.stopInsert === next.start) continue
      const attempt = probe(next[key], () => undefined)
      if (!attempt.registration) {
        for (const registration of registrations) registration.unregister()
        return { error: this.registrationError(attempt.state) }
      }
      registrations.push(attempt.registration)
    }
    return { registrations, startRegistration }
  }

  private registerIdleStart(): void {
    // Every terminal, rollback, and reload path funnels through here, so the
    // suspension must gate re-registration rather than merely unregistering
    // once. Otherwise Start is silently re-armed mid-capture.
    if (this.suspensionToken !== null) return
    if (this.startRegistration || this.recordingScopeActive) return
    const accelerator = this.currentValues().start
    const validationError = this.validateAccelerator('start', accelerator)
    if (validationError) {
      this.startRegistrationState = 'invalid'
      return
    }
    const attempt = this.tryRegister(accelerator, this.handleStart)
    this.startRegistration = attempt.registration ?? null
    this.startRegistrationState = attempt.state
  }

  /** Restarts the main-owned safety net on each suspend, never on resume. */
  private armSuspensionExpiry(): void {
    const token = this.suspensionToken
    if (token === null) return
    if (this.suspensionExpiry !== null) this.timer.clearTimeout(this.suspensionExpiry)
    this.suspensionExpiry = this.timer.setTimeout(() => {
      this.suspensionExpiry = null
      this.resumeShortcutsAfterCapture(token)
    }, SHORTCUT_CAPTURE_SUSPENSION_TIMEOUT_MS)
  }

  /**
   * A successful mutation ends the capture by definition, so main releases the
   * suspension itself rather than trusting the renderer's resume to arrive. The
   * renderer clears its own token before awaiting that call and swallows the
   * error, so a thrown resume would otherwise hold the suspension for the full
   * expiry window. For a saved Stop & Review or Cancel edit `startChanged` is
   * false and nothing re-registers Start, so dictation would be silently dead
   * for a minute.
   */
  private releaseSuspensionAfterMutation(): boolean {
    if (this.suspensionToken === null) return false
    this.clearSuspension()
    // Order matters. Clearing alone leaves a non-Start edit with Start
    // unregistered under `phase: 'idle'`, which reads as a false conflict.
    // After a Start edit the registration already exists and this no-ops.
    this.registerIdleStart()
    return true
  }

  private clearSuspension(): void {
    if (this.suspensionExpiry !== null) this.timer.clearTimeout(this.suspensionExpiry)
    this.suspensionExpiry = null
    this.suspensionToken = null
  }

  private clearRecordingScope(): void {
    for (const registration of this.scopedRegistrations.values()) registration.unregister()
    this.scopedRegistrations.clear()
    this.scopedRegistrationStates.clear()
    this.recordingScopeActive = false
    this.activeScopeSessionId = null
    this.scopeGeneration += 1
  }

  private registerScopedAction(
    action: (typeof recordingActions)[number],
    sessionId: string,
    generation: number
  ): void {
    const value = this.currentValues()[this.valueKeyForAction(action)]
    const validationError = this.validateAccelerator(action, value)
    if (validationError) {
      this.scopedRegistrationStates.set(action, 'invalid')
      return
    }
    const attempt = this.tryRegister(value, () =>
      this.handleScopedAction(action, sessionId, generation)
    )
    this.scopedRegistrationStates.set(action, attempt.state)
    if (attempt.registration) this.scopedRegistrations.set(action, attempt.registration)
  }

  private readonly handleStart = (): void => {
    if (this.sessionService.getPhase() !== 'idle') return
    void this.startFromGlobalHotkey()
  }

  private handleScopedAction(
    action: (typeof recordingActions)[number],
    sessionId: string,
    generation: number
  ): void {
    const current = this.sessionService.getCurrent()
    if (
      !this.recordingScopeActive ||
      this.activeScopeSessionId !== sessionId ||
      this.scopeGeneration !== generation ||
      current?.sessionId !== sessionId ||
      current.phase !== 'recording'
    ) {
      return
    }
    if (action === 'stop-insert') this.executeStop(sessionId, generation, 'insert')
    else if (action === 'stop-review') this.executeStop(sessionId, generation, 'review')
    else this.executeCancel(sessionId, generation)
  }

  private async startFromGlobalHotkey(): Promise<void> {
    const callbackAtMs = this.timingNow()
    this.pendingHotkeyCallbackAtMs = callbackAtMs
    try {
      // Eligibility is a synchronous window check on purpose. Awaiting anything
      // here parks the rest of the start on the next event-loop turn, and while
      // the app is hidden, idle and running no timers, macOS App Nap can throttle
      // that turn to ~130 ms warm and several seconds when deeply napped — the
      // old unconditionally awaited interceptor measured 130 ms to 4.9 s of dead
      // time before any work began. `requestStart` runs synchronously up to its
      // own first await, so beginStart, the focus check, and the child-process
      // foreground lookup all land in this native callback's turn; once that
      // lookup's timeout timer is armed the loop has work and wakes normally.
      const interceptor = this.startInterceptor
      if (interceptor?.isEligible() && (await interceptor.intercept())) return
      this.pendingInterceptorResolvedAtMs = this.timingNow()
      await this.requestStart('hotkey')
    } finally {
      if (this.pendingHotkeyCallbackAtMs === callbackAtMs) {
        this.pendingHotkeyCallbackAtMs = null
        this.pendingInterceptorResolvedAtMs = null
      }
    }
  }

  private executeStop(sessionId: string, generation: number, action: 'insert' | 'review'): void {
    if (!this.isCurrentScope(sessionId, generation)) return
    this.deactivateRecordingScopedHotkeys()
    this.overlayController.requestStop(action)
    this.emit('recording-stopped')
  }

  private executeCancel(sessionId: string, generation: number): void {
    if (!this.isCurrentScope(sessionId, generation)) return
    if (this.overlayController.requestCloseMenu()) {
      console.log('[OverlayV2] Configured cancel shortcut closed the open menu')
      return
    }
    this.deactivateRecordingScopedHotkeys()
    this.overlayController.requestCancel()
    this.emit('recording-cancelled')
  }

  private isCurrentScope(sessionId: string, generation: number): boolean {
    const current = this.sessionService.getCurrent()
    return (
      this.recordingScopeActive &&
      this.activeScopeSessionId === sessionId &&
      this.scopeGeneration === generation &&
      current?.sessionId === sessionId &&
      current.phase === 'recording'
    )
  }

  private currentValues(): ShortcutValues {
    const values = this.settingsService.getShortcutValues()
    return {
      start: normalizeHotkeyAccelerator(values.start),
      stopInsert: normalizeHotkeyAccelerator(values.stopInsert),
      stopReview: normalizeHotkeyAccelerator(values.stopReview),
      cancel: normalizeHotkeyAccelerator(values.cancel)
    }
  }

  private validateAccelerator(
    action: ShortcutAction,
    accelerator: unknown
  ): ShortcutMutationErrorCode | null {
    if (typeof accelerator !== 'string') return 'INVALID_ACCELERATOR'
    const value = normalizeHotkeyAccelerator(accelerator)
    const lower = value.toLowerCase()
    const parts = lower.split('+')
    if (parts.length === 1) {
      if (lower === 'shift') return 'SHIFT_ONLY'
      if (lower === 'escape' && action === 'cancel') return null
      return 'BARE_KEY'
    }
    if (value === 'Shift+Space' && action !== 'stop-review') {
      return 'RESERVED_RECORDING_SHORTCUT'
    }
    if (!isValidHotkeyAccelerator(value)) return 'INVALID_ACCELERATOR'
    return null
  }

  private validateShortcutSet(values: ShortcutValues): ShortcutMutationErrorCode | null {
    for (const action of ['start', ...recordingActions] as const) {
      const error = this.validateAccelerator(action, values[this.valueKeyForAction(action)])
      if (error) return error
    }
    const normalized = Object.entries(values).map(
      ([key, value]) => [key, value.toLowerCase()] as const
    )
    for (let index = 0; index < normalized.length; index += 1) {
      for (let other = index + 1; other < normalized.length; other += 1) {
        const [leftAction, leftValue] = normalized[index]!
        const [rightAction, rightValue] = normalized[other]!
        const permittedStartInsert =
          leftValue === rightValue &&
          ((leftAction === 'start' && rightAction === 'stopInsert') ||
            (leftAction === 'stopInsert' && rightAction === 'start'))
        if (leftValue === rightValue && !permittedStartInsert) return 'SHORTCUT_CONFLICT'
      }
    }
    return null
  }

  private tryRegister(accelerator: string, callback: () => void): RegistrationAttempt {
    const normalizedAccelerator = normalizeHotkeyAccelerator(accelerator)
    try {
      const success = this.globalShortcutPort.register(normalizedAccelerator, callback)
      if (!success) return { state: 'conflict' }
      return {
        state: 'registered',
        registration: {
          accelerator: normalizedAccelerator,
          unregister: () => this.globalShortcutPort.unregister(normalizedAccelerator)
        }
      }
    } catch {
      return { state: 'unavailable' }
    }
  }

  private mutationError(code: ShortcutMutationErrorCode): ShortcutMutationResult {
    return {
      status: 'error',
      code,
      message: this.mutationErrorMessage(code),
      snapshot: this.getShortcutSnapshot()
    }
  }

  private mutationErrorMessage(code: ShortcutMutationErrorCode): string {
    switch (code) {
      case 'BARE_KEY':
        return 'Choose a shortcut with a modifier and another key.'
      case 'SHIFT_ONLY':
        return 'Shift by itself is not a supported shortcut.'
      case 'RESERVED_RECORDING_SHORTCUT':
        return 'Shift+Space is reserved for Stop & Review while recording.'
      case 'INVALID_ACCELERATOR':
        return 'Choose a supported keyboard shortcut.'
      case 'SHORTCUT_CONFLICT':
        return 'Only Start and Stop & Insert may use the same shortcut.'
      case 'REGISTRATION_CONFLICT':
        return 'That shortcut is taken by another app. Choose another shortcut.'
      case 'REGISTRATION_UNAVAILABLE':
        return `${PRODUCT_NAME} could not register that shortcut. Try another shortcut.`
      case 'ACTIVE_RECORDING':
        return 'Finish or cancel the current recording before changing shortcuts.'
      case 'PERSISTENCE_FAILED':
        return `${PRODUCT_NAME} could not save those shortcuts. The previous shortcuts are still active.`
    }
  }

  private toRebindErrorCode(code: ShortcutMutationErrorCode): RebindStartHotkeyErrorCode {
    switch (code) {
      case 'BARE_KEY':
      case 'SHIFT_ONLY':
      case 'RESERVED_RECORDING_SHORTCUT':
      case 'INVALID_ACCELERATOR':
      case 'REGISTRATION_CONFLICT':
      case 'REGISTRATION_UNAVAILABLE':
        return code
      case 'SHORTCUT_CONFLICT':
      case 'ACTIVE_RECORDING':
      case 'PERSISTENCE_FAILED':
        return 'REGISTRATION_UNAVAILABLE'
    }
  }

  private registrationError(
    state: RegistrationAttempt['state']
  ): 'REGISTRATION_CONFLICT' | 'REGISTRATION_UNAVAILABLE' {
    return state === 'conflict' ? 'REGISTRATION_CONFLICT' : 'REGISTRATION_UNAVAILABLE'
  }

  private recordingRegistrationState(
    action: (typeof recordingActions)[number]
  ): ShortcutRegistrationState {
    return this.recordingScopeActive
      ? (this.scopedRegistrationStates.get(action) ?? 'unavailable')
      : 'inactive'
  }

  private valueKeyForAction(action: ShortcutAction): keyof ShortcutValues {
    switch (action) {
      case 'start':
        return 'start'
      case 'stop-insert':
        return 'stopInsert'
      case 'stop-review':
        return 'stopReview'
      case 'cancel':
        return 'cancel'
    }
  }

  private binding(
    action: ShortcutAction,
    accelerator: string,
    scope: 'global' | 'recording',
    registration: ShortcutRegistrationState
  ): ShortcutBindingSnapshot {
    return {
      action,
      accelerator: normalizeHotkeyAccelerator(accelerator),
      displayLabel: formatAcceleratorLabel(accelerator),
      scope,
      registration
    }
  }

  private sameValues(left: ShortcutValues, right: ShortcutValues): boolean {
    return (
      left.start === right.start &&
      left.stopInsert === right.stopInsert &&
      left.stopReview === right.stopReview &&
      left.cancel === right.cancel
    )
  }

  private emitProbeChanged(): void {
    this.emit('registration-changed', this.getShortcutSnapshot())
  }

  private detectActiveAppWithTimeout(): Promise<
    import('./AppDetectorService').ActiveAppInfo | null
  > {
    return new Promise((resolve) => {
      let settled = false
      const timeout = this.timer.setTimeout(() => {
        if (settled) return
        settled = true
        console.warn('[HotkeyService] Active-app detection timed out; continuing ambiguously')
        resolve(null)
      }, 1000)
      void this.appDetectorService
        .getActiveApp()
        .then((appInfo) => {
          if (settled) return
          settled = true
          this.timer.clearTimeout(timeout)
          resolve(appInfo)
        })
        .catch(() => {
          if (settled) return
          settled = true
          this.timer.clearTimeout(timeout)
          resolve(null)
        })
    })
  }
}
