import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'

import {
  IpcChannels,
  TranscriptionErrorCode,
  isOverlayInteractivePayload,
  isOverlayLayout,
  isOverlayMenuStatePayload,
  isOverlaySessionActionPayload,
  type OverlayMenuStatePayload,
  type StartRecordingPayload,
  type StartTimingDurations,
  type StartTimingRendererDurations,
  type OverlayDisplayMetrics
} from '@common/ipcEvents'
import {
  isSessionIdPayload,
  isSessionMessageActionPayload,
  isSessionMessageBoundsPayload
} from '@common/types/transcriptionSession'
import { isOverlayOpenAppViewPayload, resolveMirroredMenuBounds } from '@common/types/overlayMenu'
import type { OnboardingTryErrorCode } from '@common/types/onboarding'
import type { ReadinessSnapshot } from '@common/types/readiness'
import { PRODUCT_NAME } from '@common/product'
import type { VoiceFeatures } from '@common/voiceFeatures'

import type { WindowManager } from '../WindowManager'
import type { TranscriptionSessionService } from '../../features/transcription/TranscriptionSessionService'
import type { OverlayNativeHelperService } from '../OverlayNativeHelperService'
import type {
  CaptureStartResult,
  CaptureStopResult
} from '../../features/transcription/capture/CaptureService'
import type { CaptureStartFailureCode } from '../../features/transcription/capture/MicrophoneCapturePort'
import type {
  OverlayController,
  OverlayStartSource,
  OverlayStartTiming,
  OverlayStopAction
} from './OverlayController'
import { SafeLogger } from '../SafeLogger'

const logger = new SafeLogger('OverlayV2')

const PAGE_READY_TIMEOUT_MS = 10_000
const EXIT_ACK_TIMEOUT_MS = 700
const monotonicNow = (): number => performance.timeOrigin + performance.now()

const START_FAILURE_FALLBACK_MESSAGE =
  'Couldn’t start dictation, check microphone access and your transcription model'
const MICROPHONE_BLOCKED_MESSAGE = `Microphone access is blocked, allow ${PRODUCT_NAME} in System Settings, then try dictating again`
const PROCESSING_FAILURE_MESSAGE = 'Failed to process the dictation'

/** The capture engine as this controller drives it; `CaptureService` in production. */
export interface SessionCapture {
  start(sessionId: string): Promise<CaptureStartResult>
  stop(sessionId: string): Promise<CaptureStopResult> | null
  cancel(sessionId: string): Promise<void>
  onInputLoss(listener: (sessionId: string) => void): () => void
  onVoiceFeatures(listener: (sessionId: string, features: VoiceFeatures) => void): () => void
}

export interface RecordingReadinessPort {
  hasAvailableSelectedTranscriptionModel(): Promise<boolean>
  getReadiness(): Promise<
    Pick<ReadinessSnapshot, 'transcription' | 'microphone' | 'recommendedMessage'>
  >
}

export interface SessionAudioSink {
  submit(sessionId: string, wav: Buffer): void
}

/** Everything main needs to run a dictation's capture itself instead of asking the renderer. */
export interface MainCaptureDependencies {
  capture: SessionCapture
  readiness: RecordingReadinessPort
  audioSink: SessionAudioSink
}

interface MainCaptureStart {
  result: CaptureStartResult
  modelReadyAtMs: number
  liveAtMs: number
}

type MainStartTimingDurations = Pick<
  StartTimingDurations,
  | 'hotkeyCallbackToInterceptorResolvedMs'
  | 'interceptorResolvedToSessionCreatedMs'
  | 'sessionCreatedToForegroundAppLookupStartMs'
  | 'hotkeyCallbackToForegroundAppLookupStartMs'
  | 'foregroundAppLookupMs'
  | 'foregroundAppLookupResolutionToPageReadyMs'
  | 'pageReadyToNativeShowMs'
>

interface PendingStartTiming {
  main: MainStartTimingDurations
  renderer?: StartTimingRendererDurations
  recordingAcknowledged: boolean
}

const roundDuration = (duration: number): number => Math.round(Math.max(0, duration) * 10) / 10

const roundStartTimingDurations = (durations: StartTimingDurations): StartTimingDurations => ({
  hotkeyCallbackToInterceptorResolvedMs: roundDuration(
    durations.hotkeyCallbackToInterceptorResolvedMs
  ),
  interceptorResolvedToSessionCreatedMs: roundDuration(
    durations.interceptorResolvedToSessionCreatedMs
  ),
  sessionCreatedToForegroundAppLookupStartMs: roundDuration(
    durations.sessionCreatedToForegroundAppLookupStartMs
  ),
  hotkeyCallbackToForegroundAppLookupStartMs: roundDuration(
    durations.hotkeyCallbackToForegroundAppLookupStartMs
  ),
  foregroundAppLookupMs: roundDuration(durations.foregroundAppLookupMs),
  foregroundAppLookupResolutionToPageReadyMs: roundDuration(
    durations.foregroundAppLookupResolutionToPageReadyMs
  ),
  pageReadyToNativeShowMs: roundDuration(durations.pageReadyToNativeShowMs),
  nativeShowToRendererStartReceiptMs: roundDuration(durations.nativeShowToRendererStartReceiptMs),
  rendererStartReceiptToModelReadyMs: roundDuration(durations.rendererStartReceiptToModelReadyMs),
  modelReadyToGetUserMediaCompletionMs: roundDuration(
    durations.modelReadyToGetUserMediaCompletionMs
  ),
  getUserMediaCompletionToRecordingAcknowledgementMs: roundDuration(
    durations.getUserMediaCompletionToRecordingAcknowledgementMs
  )
})

export class V2OverlayController implements OverlayController {
  private prepared = false
  private pageReady = false
  private resolvePageReady: (() => void) | null = null
  private exitResolvers = new Map<string, () => void>()
  private openMenuSessionId: string | null = null
  private lastMirroredMenu: OverlayMenuStatePayload['menu'] = null
  private lastMirroredMenuBounds: OverlayMenuStatePayload['bounds'] = null
  private messageRetryHandler: (() => void) | null = null
  private sessionFailureHandler: (() => void) | null = null
  private sessionCancellationHandler: (() => void) | null = null
  private recordingScopeStartedHandler: ((sessionId: string) => void) | null = null
  private stopInsertHandler: ((sessionId: string) => void) | null = null
  private recordingScopeEndedHandler:
    | ((
        sessionId: string,
        outcome: 'processing' | 'cancelled' | 'failed',
        errorCode?: OnboardingTryErrorCode
      ) => boolean | void)
    | null = null
  private readonly pendingStartTimings = new Map<string, PendingStartTiming>()
  private mainCapture: MainCaptureDependencies | null = null
  private mainCaptureSubscriptions: Array<() => void> = []
  private readonly pendingMainCaptures = new Map<string, Promise<MainCaptureStart>>()
  /** Sessions whose input was lost while the device was still opening; they end in Review once live. */
  private readonly inputLostBeforeLive = new Set<string>()
  /** Sessions the overlay already heard go live while the foreground lookup was still running. */
  private readonly liveAnnounced = new Set<string>()
  /** Sessions that went live before the overlay's readiness handshake, with their start instant. */
  private readonly liveBeforeReady = new Map<string, number>()
  private readonly pageReadyPromise = new Promise<void>((resolve) => {
    this.resolvePageReady = resolve
  })

  constructor(
    private readonly windowManager: WindowManager,
    private readonly sessionService: TranscriptionSessionService,
    private readonly nativeHelperService: OverlayNativeHelperService,
    private readonly timingNow: () => number = monotonicNow
  ) {}

  public prepare(): void {
    if (this.prepared) return
    this.prepared = true
    this.nativeHelperService.warmFocusedWindowLookup()
    ipcMain.on(IpcChannels.OVERLAY_V2_READY, this.handleReady)
    ipcMain.on(IpcChannels.OVERLAY_V2_SET_INTERACTIVE, this.handleInteractive)
    ipcMain.on(IpcChannels.OVERLAY_V2_SET_LAYOUT, this.handleLayout)
    ipcMain.on(IpcChannels.OVERLAY_V2_BEGIN_DRAG, this.handleBeginDrag)
    ipcMain.on(IpcChannels.OVERLAY_V2_END_DRAG, this.handleEndDrag)
    ipcMain.on(IpcChannels.OVERLAY_V2_MENU_STATE, this.handleMenuState)
    ipcMain.on(IpcChannels.OVERLAY_V2_SESSION_ACTION, this.handleSessionAction)
    ipcMain.on(IpcChannels.OVERLAY_V2_OPEN_APP_VIEW, this.handleOpenAppView)
    ipcMain.on(IpcChannels.OVERLAY_V2_MESSAGE_BOUNDS, this.handleMessageBounds)
    ipcMain.on(IpcChannels.OVERLAY_V2_MESSAGE_ACTION, this.handleMessageAction)
    ipcMain.on(IpcChannels.OVERLAY_EXIT_COMPLETE, this.handleExitComplete)
    ipcMain.handle(IpcChannels.GET_OVERLAY_DISPLAY_METRICS, this.handleDisplayMetrics)
    this.windowManager.setV2RendererFailureHandler(this.handleRendererFailure)
    this.windowManager.setV2InteractiveChangeHandler((state) => {
      this.windowManager.sendMessageToEditorOverlay(
        IpcChannels.OVERLAY_V2_INTERACTIVE_CHANGED,
        state
      )
    })
    this.windowManager.setV2GlobalPointerHandlers(
      () => this.nativeHelperService.isPrimaryMouseButtonPressed(),
      () => this.requestCloseMenu()
    )
    this.windowManager.setV2NativeWindowOffsetter((nativeHandle, deltaX, deltaY) =>
      this.nativeHelperService.offsetWindowFrame(nativeHandle, deltaX, deltaY)
    )
    this.windowManager.setV2FocusedWindowBoundsProvider(() =>
      this.nativeHelperService.getFrontmostApplicationWindowBounds()
    )
    this.windowManager.createV2OverlayWindow()
  }

  /**
   * Gives this controller main-owned capture. With it set, the renderer never
   * opens the microphone: main starts capture when a session is created, reports
   * recording-live and levels to the overlay, and hands the take to processing.
   */
  public setMainCapture(dependencies: MainCaptureDependencies | null): void {
    for (const unsubscribe of this.mainCaptureSubscriptions) unsubscribe()
    this.mainCaptureSubscriptions = []
    this.mainCapture = dependencies
    if (!dependencies) return
    this.mainCaptureSubscriptions.push(
      dependencies.capture.onInputLoss((sessionId) => {
        const current = this.sessionService.getCurrent()
        if (current?.sessionId !== sessionId) return
        if (current.phase === 'starting') {
          // Capture begins before the session is recording, so a loss here
          // would be ignored by requestStop. Remember it and apply it once live,
          // so no later Stop & Insert can route the recovered take away from Review.
          this.inputLostBeforeLive.add(sessionId)
          return
        }
        this.requestStop('review', 'microphone-disconnected')
      }),
      dependencies.capture.onVoiceFeatures((sessionId, features) => {
        if (this.sessionService.getCurrent()?.sessionId !== sessionId) return
        this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_VOICE_FEATURES, {
          sessionId,
          features
        })
      })
    )
  }

  public prepareCapture(sessionId: string): void {
    if (this.sessionService.getSession(sessionId)?.phase !== 'starting') return
    this.beginMainCapture(sessionId)
  }

  public discardPreparedCapture(sessionId: string): void {
    this.pendingMainCaptures.delete(sessionId)
    void this.mainCapture?.capture.cancel(sessionId)
  }

  public async requestStart(
    payload: StartRecordingPayload,
    source: OverlayStartSource,
    sessionId?: string,
    startTiming?: OverlayStartTiming
  ): Promise<boolean> {
    void source
    if (!sessionId || this.sessionService.getSession(sessionId)?.phase !== 'starting') return false
    if (!this.prepared) this.prepare()
    try {
      await Promise.race([
        this.pageReadyPromise,
        new Promise<never>((_resolve, reject) => {
          setTimeout(
            () => reject(new Error('V2 overlay page readiness timed out')),
            PAGE_READY_TIMEOUT_MS
          )
        })
      ])
    } catch {
      console.error('[OverlayV2] Cannot start before renderer readiness')
      this.windowManager.hideV2Overlay()
      return false
    }

    const pageReadyAtMs = this.timingNow()

    this.openMenuSessionId = null
    this.lastMirroredMenu = null
    this.lastMirroredMenuBounds = null
    this.windowManager.setV2OverlayMenuBounds(null)
    this.windowManager.setV2OverlayPillHitTestingEnabled(true)
    this.windowManager.showV2Overlay()
    const nativeShowAtMs = this.timingNow()
    if (startTiming) {
      this.pendingStartTimings.set(sessionId, {
        main: {
          hotkeyCallbackToInterceptorResolvedMs: startTiming.hotkeyCallbackToInterceptorResolvedMs,
          interceptorResolvedToSessionCreatedMs: startTiming.interceptorResolvedToSessionCreatedMs,
          sessionCreatedToForegroundAppLookupStartMs:
            startTiming.sessionCreatedToForegroundAppLookupStartMs,
          hotkeyCallbackToForegroundAppLookupStartMs:
            startTiming.hotkeyCallbackToForegroundAppLookupStartMs,
          foregroundAppLookupMs: startTiming.foregroundAppLookupMs,
          foregroundAppLookupResolutionToPageReadyMs:
            pageReadyAtMs - startTiming.foregroundAppLookupResolvedAtMs,
          pageReadyToNativeShowMs: nativeShowAtMs - pageReadyAtMs
        },
        recordingAcknowledged: false
      })
    }
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.START_RECORDING, {
      sessionId,
      appInfo: payload,
      ...(startTiming ? { startTiming: { nativeShowAtMs } } : {})
    })
    logger.info('overlay-start-dispatched')
    if (this.mainCapture) void this.completeMainStart(sessionId, nativeShowAtMs)
    return true
  }

  public requestStop(
    action: OverlayStopAction,
    terminationReason: 'microphone-disconnected' | null = null
  ): void {
    const session = this.sessionService.getCurrent()
    if (!session || session.phase !== 'recording') {
      console.log(`[Session] Ignored stop (${action}) during ${session?.phase ?? 'idle'}`)
      return
    }
    if (!this.sessionService.freezeStopAction(session.sessionId, action, terminationReason)) return
    if (action === 'insert') {
      try {
        this.stopInsertHandler?.(session.sessionId)
      } catch {
        console.warn('[Session] Insert-target capture failed; inserting in place')
      }
    }
    this.recordingScopeEndedHandler?.(session.sessionId, 'processing')
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.STOP_RECORDING, {
      sessionId: session.sessionId
    })
    if (this.mainCapture) void this.finishMainCapture(session.sessionId)
  }

  public requestCancel(): void {
    const cancelled = this.sessionService.cancelCurrent()
    if (!cancelled.accepted || !cancelled.sessionId) return
    this.pendingStartTimings.delete(cancelled.sessionId)
    this.pendingMainCaptures.delete(cancelled.sessionId)
    this.inputLostBeforeLive.delete(cancelled.sessionId)
    this.liveAnnounced.delete(cancelled.sessionId)
    this.liveBeforeReady.delete(cancelled.sessionId)
    void this.mainCapture?.capture.cancel(cancelled.sessionId)
    this.recordingScopeEndedHandler?.(cancelled.sessionId, 'cancelled')
    // The session service intentionally knows nothing about onboarding. Notify the narrow
    // owner only after this controller accepted a real cancellation, so every UI/global/renderer
    // failure cancellation route releases a pending practice recording without broad IPC.
    this.sessionCancellationHandler?.()
    this.openMenuSessionId = null
    this.lastMirroredMenu = null
    this.lastMirroredMenuBounds = null
    this.windowManager.setV2OverlayMenuBounds(null)
    this.windowManager.setV2OverlayPillHitTestingEnabled(true)
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.CANCEL_TRANSCRIPTION, {
      sessionId: cancelled.sessionId
    })
    this.windowManager.hideV2Overlay()
  }

  public requestCloseMenu(): boolean {
    const session = this.sessionService.getCurrent()
    if (!session || this.openMenuSessionId !== session.sessionId) return false
    this.openMenuSessionId = null
    this.lastMirroredMenu = null
    this.lastMirroredMenuBounds = null
    this.windowManager.setV2OverlayMenuBounds(null)
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_V2_CLOSE_MENU, {
      sessionId: session.sessionId
    })
    return true
  }

  public requestExit(sessionId: string): Promise<{ hiddenAt: number }> {
    return new Promise((resolve) => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        this.exitResolvers.delete(sessionId)
        this.openMenuSessionId = null
        this.lastMirroredMenu = null
        this.lastMirroredMenuBounds = null
        this.windowManager.setV2OverlayMenuBounds(null)
        this.windowManager.hideV2Overlay()
        resolve({ hiddenAt: Date.now() })
      }
      this.exitResolvers.set(sessionId, finish)
      this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_EXIT_REQUEST, { sessionId })
      setTimeout(finish, EXIT_ACK_TIMEOUT_MS)
    })
  }

  public presentMessage(
    sessionId: string,
    level: 'error' | 'warning',
    text: string,
    code?: TranscriptionErrorCode
  ): void {
    if (this.sessionService.getSession(sessionId)?.phase !== 'message') return
    this.openMenuSessionId = null
    this.lastMirroredMenu = null
    this.lastMirroredMenuBounds = null
    this.windowManager.setV2OverlayMenuBounds(null)
    this.windowManager.setV2OverlayPillHitTestingEnabled(false)
    this.windowManager.showV2Overlay()
    this.windowManager.sendMessageToEditorOverlay(
      level === 'error' ? IpcChannels.TRANSCRIPTION_ERROR : IpcChannels.TRANSCRIPTION_WARNING,
      {
        sessionId,
        level,
        text,
        status: level,
        code: code ?? TranscriptionErrorCode.UNKNOWN_ERROR,
        message: text
      }
    )
    logger.info('message-card-shown')
  }

  public setMessageRetryHandler(handler: (() => void) | null): void {
    this.messageRetryHandler = handler
  }

  /** Reports renderer-side capture/processing failures without exposing their raw message. */
  public setSessionFailureHandler(handler: (() => void) | null): void {
    this.sessionFailureHandler = handler
  }

  /** Runs after an accepted normal-session cancellation. */
  public setSessionCancellationHandler(handler: (() => void) | null): void {
    this.sessionCancellationHandler = handler
  }

  public setRecordingScopeHandlers(
    started: ((sessionId: string) => void) | null,
    ended:
      | ((
          sessionId: string,
          outcome: 'processing' | 'cancelled' | 'failed',
          errorCode?: OnboardingTryErrorCode
        ) => boolean | void)
      | null
  ): void {
    this.recordingScopeStartedHandler = started
    this.recordingScopeEndedHandler = ended
  }

  /**
   * Runs synchronously at Stop & Insert, before any await, so it observes the app and text field
   * the person was in when they stopped rather than wherever they click next.
   */
  public setStopInsertHandler(handler: ((sessionId: string) => void) | null): void {
    this.stopInsertHandler = handler
  }

  public dispose(): void {
    this.stopInsertHandler = null
    if (!this.prepared) return
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_READY, this.handleReady)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_SET_INTERACTIVE, this.handleInteractive)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_SET_LAYOUT, this.handleLayout)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_BEGIN_DRAG, this.handleBeginDrag)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_END_DRAG, this.handleEndDrag)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_MENU_STATE, this.handleMenuState)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_SESSION_ACTION, this.handleSessionAction)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_OPEN_APP_VIEW, this.handleOpenAppView)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_MESSAGE_BOUNDS, this.handleMessageBounds)
    ipcMain.removeListener(IpcChannels.OVERLAY_V2_MESSAGE_ACTION, this.handleMessageAction)
    ipcMain.removeListener(IpcChannels.OVERLAY_EXIT_COMPLETE, this.handleExitComplete)
    ipcMain.removeHandler(IpcChannels.GET_OVERLAY_DISPLAY_METRICS)
    this.windowManager.setV2RendererFailureHandler(null)
    this.windowManager.setV2InteractiveChangeHandler(null)
    this.windowManager.setV2GlobalPointerHandlers(null, null)
    this.windowManager.setV2NativeWindowOffsetter(null)
    this.windowManager.setV2FocusedWindowBoundsProvider(null)
    this.messageRetryHandler = null
    this.sessionFailureHandler = null
    this.sessionCancellationHandler = null
    this.recordingScopeStartedHandler = null
    this.recordingScopeEndedHandler = null
    this.pendingStartTimings.clear()
    this.pendingMainCaptures.clear()
    this.liveAnnounced.clear()
    this.liveBeforeReady.clear()
    this.inputLostBeforeLive.clear()
    this.setMainCapture(null)
    this.prepared = false
  }

  /**
   * Starts main-owned capture the moment a session exists, so the device start
   * overlaps the foreground-app lookup and overlay presentation. The model check
   * stays ahead of the device: the microphone never opens for a dictation that
   * could not be transcribed.
   */
  private beginMainCapture(sessionId: string): void {
    if (!this.mainCapture || this.pendingMainCaptures.has(sessionId)) return
    const { capture, readiness } = this.mainCapture
    const started = (async (): Promise<MainCaptureStart> => {
      const modelAvailable = await readiness
        .hasAvailableSelectedTranscriptionModel()
        .catch(() => false)
      const modelReadyAtMs = this.timingNow()
      if (!modelAvailable) {
        return {
          result: { status: 'failed', code: 'CAPTURE_FAILED' },
          modelReadyAtMs,
          liveAtMs: modelReadyAtMs
        }
      }
      if (this.sessionService.getSession(sessionId)?.phase !== 'starting') {
        return { result: { status: 'cancelled' }, modelReadyAtMs, liveAtMs: modelReadyAtMs }
      }
      const result = await capture.start(sessionId)
      const liveAtMs = this.timingNow()
      // Tell the overlay the moment the device is live so its start cue and timer do not
      // wait for the foreground-app lookup. Before the readiness handshake the event would
      // be lost, so it waits for the handshake instead.
      if (
        result.status === 'live' &&
        this.sessionService.getSession(sessionId)?.phase === 'starting'
      ) {
        if (this.pageReady) this.announceLive(sessionId, result.startedAt)
        else this.liveBeforeReady.set(sessionId, result.startedAt)
      }
      return { result, modelReadyAtMs, liveAtMs }
    })()
    this.pendingMainCaptures.set(sessionId, started)
  }

  private async completeMainStart(sessionId: string, nativeShowAtMs: number): Promise<void> {
    if (!this.mainCapture) return
    this.beginMainCapture(sessionId)
    const pending = this.pendingMainCaptures.get(sessionId)
    if (!pending) return
    const { result, modelReadyAtMs, liveAtMs } = await pending
    this.pendingMainCaptures.delete(sessionId)
    if (this.sessionService.getSession(sessionId)?.phase !== 'starting') {
      // Cancelled while the device was opening; a device that still came up is released.
      this.inputLostBeforeLive.delete(sessionId)
      this.liveAnnounced.delete(sessionId)
      this.liveBeforeReady.delete(sessionId)
      if (result.status === 'live') void this.mainCapture.capture.cancel(sessionId)
      return
    }
    if (result.status === 'cancelled') {
      this.inputLostBeforeLive.delete(sessionId)
      return
    }
    if (result.status === 'failed') {
      this.inputLostBeforeLive.delete(sessionId)
      await this.failMainStart(sessionId, result.code)
      return
    }
    if (!this.sessionService.markRecordingStarted(sessionId, result.startedAt)) {
      this.liveAnnounced.delete(sessionId)
      void this.mainCapture.capture.cancel(sessionId)
      return
    }
    const acknowledgedAtMs = this.timingNow()
    if (!this.liveAnnounced.delete(sessionId)) {
      this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_RECORDING_LIVE, {
        sessionId,
        startedAt: result.startedAt
      })
    }
    const timing = this.pendingStartTimings.get(sessionId)
    if (timing) {
      // Same keys as the renderer-owned path, measured from the overlay's native
      // show so the eleven durations still sum to hotkey-to-live. A stage that
      // finished while the foreground lookup was still running reports zero.
      const modelReady = Math.max(nativeShowAtMs, modelReadyAtMs)
      const live = Math.max(modelReady, liveAtMs)
      timing.renderer = {
        nativeShowToRendererStartReceiptMs: 0,
        rendererStartReceiptToModelReadyMs: modelReady - nativeShowAtMs,
        modelReadyToGetUserMediaCompletionMs: live - modelReady,
        getUserMediaCompletionToRecordingAcknowledgementMs: Math.max(0, acknowledgedAtMs - live)
      }
      timing.recordingAcknowledged = true
      this.logCompletedStartTiming(sessionId)
    }
    this.recordingScopeStartedHandler?.(sessionId)
    if (this.inputLostBeforeLive.delete(sessionId)) {
      this.requestStop('review', 'microphone-disconnected')
    }
  }

  /** Resolves the same message the renderer path showed for a start that never went live. */
  private async failMainStart(sessionId: string, code: CaptureStartFailureCode): Promise<void> {
    let message = START_FAILURE_FALLBACK_MESSAGE
    let failureCode: CaptureStartFailureCode = code
    try {
      const readiness = await this.mainCapture!.readiness.getReadiness()
      if (!readiness.transcription.usable) {
        message = readiness.recommendedMessage
      } else if (readiness.microphone === 'denied' || readiness.microphone === 'restricted') {
        failureCode = 'MICROPHONE_BLOCKED'
        message = MICROPHONE_BLOCKED_MESSAGE
      }
    } catch {
      // Keep the finite fallback message when status is temporarily unavailable.
    }
    if (this.sessionService.getSession(sessionId)?.phase !== 'starting') return
    this.concludeStartFailure(sessionId, failureCode, message)
  }

  private concludeStartFailure(
    sessionId: string,
    code: CaptureStartFailureCode | 'PROCESSING_FAILED',
    message: string
  ): void {
    this.pendingStartTimings.delete(sessionId)
    this.inputLostBeforeLive.delete(sessionId)
    if (!this.sessionService.markStartFailed(sessionId)) return
    const tryErrorCode: OnboardingTryErrorCode =
      code === 'MICROPHONE_BLOCKED' ? 'MICROPHONE_BLOCKED' : 'TRANSCRIPTION_FAILED'
    const handledByTry =
      this.recordingScopeEndedHandler?.(sessionId, 'failed', tryErrorCode) === true
    if (handledByTry) {
      this.sessionService.dismissMessage(sessionId)
      this.windowManager.hideV2Overlay()
      this.windowManager.setV2OverlayPillHitTestingEnabled(true)
      return
    }
    this.sessionFailureHandler?.()
    this.presentMessage(sessionId, 'error', message)
  }

  /** Hands the take to processing only once the device has drained and the release is recorded. */
  private async finishMainCapture(sessionId: string): Promise<void> {
    const stopping = this.mainCapture?.capture.stop(sessionId)
    if (!stopping) {
      this.failProcessing(sessionId, PROCESSING_FAILURE_MESSAGE)
      return
    }
    let result: CaptureStopResult
    try {
      result = await stopping
    } catch {
      console.error('[Session] Main capture could not deliver the recording')
      this.failProcessing(sessionId, PROCESSING_FAILURE_MESSAGE)
      return
    }
    if (!this.sessionService.isCurrentAndNotCancelled(sessionId)) return
    if (!this.sessionService.acknowledgeAudioReleased(sessionId, true, true)) {
      console.warn('[Session] Ignored a main capture release the session could not accept')
      return
    }
    this.mainCapture?.audioSink.submit(sessionId, result.wav)
  }

  private failProcessing(sessionId: string, message: string): void {
    if (!this.sessionService.beginFinalization(sessionId)) return
    const handledByTry =
      this.recordingScopeEndedHandler?.(sessionId, 'failed', 'TRANSCRIPTION_FAILED') === true
    if (!handledByTry) this.sessionFailureHandler?.()
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_FINALIZING, { sessionId })
    void this.requestExit(sessionId).then(() => {
      if (handledByTry) {
        this.sessionService.complete(sessionId)
        return
      }
      if (!this.sessionService.presentMessage(sessionId)) return
      this.presentMessage(sessionId, 'error', message)
    })
  }

  private readonly handleReady = (event: IpcMainEvent): void => {
    if (!this.isTrustedOverlayEvent(event)) {
      console.warn('[OverlayV2] Rejected ready event from non-overlay renderer')
      return
    }
    if (this.pageReady) return
    this.pageReady = true
    // A device that went live during the handshake is announced now, ahead of any start
    // still waiting on the foreground lookup; a session cancelled meanwhile stays silent.
    for (const [sessionId, startedAt] of this.liveBeforeReady) {
      if (this.sessionService.getSession(sessionId)?.phase === 'starting') {
        this.announceLive(sessionId, startedAt)
      }
    }
    this.liveBeforeReady.clear()
    this.resolvePageReady?.()
    this.resolvePageReady = null
    logger.info('renderer-ready')
  }

  /** Sends recording-live once; completeMainStart then knows not to repeat it after the start. */
  private announceLive(sessionId: string, startedAt: number): void {
    this.liveAnnounced.add(sessionId)
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_RECORDING_LIVE, {
      sessionId,
      startedAt
    })
  }

  private readonly handleInteractive = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event)) {
      console.warn('[OverlayV2] Rejected interactive event from non-overlay renderer')
      return
    }
    if (!isOverlayInteractivePayload(payload)) {
      console.warn('[OverlayV2] Rejected malformed interactive payload')
      return
    }
    this.windowManager.setV2OverlayInteractive(payload.interactive)
  }

  private logCompletedStartTiming(sessionId: string): void {
    const timing = this.pendingStartTimings.get(sessionId)
    if (!timing?.renderer || !timing.recordingAcknowledged) return
    const durations: StartTimingDurations = {
      ...timing.main,
      ...timing.renderer
    }
    const roundedDurations = roundStartTimingDurations(durations)
    console.log(`[StartTiming] ${JSON.stringify(roundedDurations)}`)
    this.pendingStartTimings.delete(sessionId)
  }

  private readonly handleLayout = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isOverlayLayout(payload)) {
      console.warn('[OverlayV2] Rejected malformed/non-overlay layout payload')
      return
    }
    this.windowManager.setV2OverlayLayout(payload)
  }

  private readonly handleBeginDrag = (event: IpcMainEvent, payload: unknown): void => {
    if (
      !this.isTrustedOverlayEvent(event) ||
      !isSessionIdPayload(payload) ||
      !['recording', 'processing'].includes(
        this.sessionService.getSession(payload.sessionId)?.phase ?? ''
      )
    ) {
      console.warn('[OverlayV2] Rejected malformed/stale/non-overlay drag start')
      return
    }
    this.windowManager.beginV2OverlayDrag()
  }

  private readonly handleEndDrag = (event: IpcMainEvent, payload: unknown): void => {
    if (
      !this.isTrustedOverlayEvent(event) ||
      !isSessionIdPayload(payload) ||
      !['recording', 'processing'].includes(
        this.sessionService.getSession(payload.sessionId)?.phase ?? ''
      )
    ) {
      console.warn('[OverlayV2] Rejected malformed/stale/non-overlay drag end')
      return
    }
    this.windowManager.endV2OverlayDrag()
  }

  private readonly handleMenuState = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isOverlayMenuStatePayload(payload)) {
      console.warn('[OverlayV2] Rejected malformed/non-overlay menu state')
      return
    }
    const session = this.sessionService.getSession(payload.sessionId)
    if (!session || session.cancelled) {
      console.warn(`[OverlayV2] Ignored stale menu state: ${payload.sessionId}`)
      return
    }
    const menuChanged = payload.menu !== this.lastMirroredMenu
    const mirroredBounds = resolveMirroredMenuBounds(
      this.lastMirroredMenu,
      this.lastMirroredMenuBounds,
      payload
    )
    this.openMenuSessionId = payload.menu === null ? null : payload.sessionId
    this.lastMirroredMenuBounds = mirroredBounds
    this.windowManager.setV2OverlayMenuBounds(mirroredBounds)
    if (menuChanged) {
      logger.info('menu-state-changed')
      this.lastMirroredMenu = payload.menu
    }
  }

  private readonly handleSessionAction = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isOverlaySessionActionPayload(payload)) {
      console.warn('[OverlayV2] Rejected malformed/non-overlay session action')
      return
    }
    if (this.sessionService.getCurrent()?.sessionId !== payload.sessionId) {
      console.warn(`[OverlayV2] Ignored stale session action: ${payload.sessionId}`)
      return
    }
    this.openMenuSessionId = null
    this.lastMirroredMenu = null
    this.lastMirroredMenuBounds = null
    this.windowManager.setV2OverlayMenuBounds(null)
    if (payload.action === 'cancel') this.requestCancel()
    else this.requestStop(payload.action)
  }

  private readonly handleOpenAppView = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isOverlayOpenAppViewPayload(payload)) {
      console.warn('[OverlayV2] Rejected malformed/non-overlay app view request')
      return
    }
    if (this.sessionService.getCurrent()?.sessionId !== payload.sessionId) return
    this.requestCloseMenu()
    this.windowManager.showAppViewFromOverlay(payload.view)
  }

  private readonly handleMessageBounds = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isSessionMessageBoundsPayload(payload)) {
      console.warn('[OverlayV2] Rejected malformed/non-overlay message bounds')
      return
    }
    if (this.sessionService.getSession(payload.sessionId)?.phase !== 'message') {
      console.warn(`[OverlayV2] Ignored stale message bounds: ${payload.sessionId}`)
      return
    }
    this.windowManager.setV2OverlayMenuBounds(payload.bounds)
  }

  private readonly handleMessageAction = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isSessionMessageActionPayload(payload)) {
      console.warn('[OverlayV2] Rejected malformed/non-overlay message action')
      return
    }
    if (!this.sessionService.dismissMessage(payload.sessionId)) {
      console.warn(`[OverlayV2] Ignored stale message action: ${payload.sessionId}`)
      return
    }
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.CANCEL_TRANSCRIPTION, {
      sessionId: payload.sessionId
    })
    this.windowManager.hideV2Overlay()
    this.windowManager.setV2OverlayPillHitTestingEnabled(true)
    if (payload.action === 'retry') {
      setTimeout(() => this.messageRetryHandler?.(), 250)
    }
  }

  private readonly handleExitComplete = (event: IpcMainEvent, payload: unknown): void => {
    if (!this.isTrustedOverlayEvent(event) || !isSessionIdPayload(payload)) {
      console.warn('[Session] Rejected malformed/non-overlay exit acknowledgement')
      return
    }
    logger.info('exit-acknowledged')
    this.exitResolvers.get(payload.sessionId)?.()
  }

  private readonly handleRendererFailure = (reason: string): void => {
    if (reason === 'window-closed' && !this.sessionService.getCurrent()) {
      logger.info('overlay-closed-idle')
    } else {
      logger.warn('overlay-renderer-failed')
    }
    this.requestCancel()
  }

  private isTrustedOverlayEvent(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    try {
      this.windowManager.assertTrustedOverlayRenderer(event)
      return true
    } catch {
      return false
    }
  }

  private readonly handleDisplayMetrics = (
    event: IpcMainInvokeEvent,
    layout: unknown
  ): OverlayDisplayMetrics | null => {
    if (!this.isTrustedOverlayEvent(event)) {
      throw new Error('Overlay display metrics are restricted to the overlay renderer')
    }
    if (!isOverlayLayout(layout)) throw new Error('Invalid overlay layout')
    return this.windowManager.getV2OverlayDisplayMetrics(layout)
  }
}
