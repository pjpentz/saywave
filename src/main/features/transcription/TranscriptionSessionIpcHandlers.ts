import { promises as fs } from 'fs'
import { tmpdir } from 'os'

import {
  IpcChannels,
  TranscriptionErrorCode,
  type TranscriptionErrorResponse,
  type TranscriptionWarningResponse
} from '@common/ipcEvents'

import type { OverlayController } from '../../services/overlay/OverlayController'
import type { WindowManager } from '../../services/WindowManager'
import type { HistoryService } from '../history/HistoryService'
import type { AudioService } from './AudioService'
import type { TranscriptionSessionService } from './TranscriptionSessionService'
import { resolveTranscriptionDestination } from './resolveTranscriptionDestination'
import { claimSessionAudioBlob, createSessionAudioPaths } from './AudioSessionFiles'
import { NoSpeechDetectedError } from './providers/NoSpeechDetectedError'
import { PartialLocalTranscriptError } from './providers/PartialLocalTranscriptError'
import type { TranscriptionWorkflowService } from './TranscriptionWorkflowService'
import { type ExternalInsertAdapter } from './ExternalInsertAdapter'
import { createProductionExternalInsertAdapter } from './ElectronExternalInsertAdapter'
import { NOOP_SESSION_ARTIFACT_SINK, type SessionArtifactSink } from '../../testing/E2eArtifactSink'
import { toTranscriptionRecoveryResponse } from './TranscriptionRecovery'
import type { OnboardingTryCoordinator } from './OnboardingTryCoordinator'
import type { OnboardingTryErrorCode } from '../../../common/types/onboarding'

export interface TranscriptionSessionOutcomeObserver {
  completed(action: 'review' | 'insert'): void
  failed(message: string): void
}

const NOOP_SESSION_OUTCOME_OBSERVER: TranscriptionSessionOutcomeObserver = {
  completed: () => undefined,
  failed: () => undefined
}

const MICROPHONE_DISCONNECTED_REVIEW_MESSAGE =
  'Microphone disconnected, dictation stopped and your text is in Review'
const MICROPHONE_DISCONNECTED_EMPTY_MESSAGE =
  'Microphone disconnected before any audio was captured.'
const NO_SPEECH_MESSAGE = 'No speech was detected. Try again and speak a little longer.'

export class TranscriptionSessionIpcHandlers {
  constructor(
    private readonly windowManager: WindowManager,
    private readonly audioService: AudioService,
    private readonly transcriptionService: TranscriptionWorkflowService,
    private readonly historyService: HistoryService,
    private readonly sessionService: TranscriptionSessionService,
    private readonly overlayController: OverlayController,
    private readonly externalInsertAdapter: ExternalInsertAdapter = createProductionExternalInsertAdapter(),
    private readonly artifactSink: SessionArtifactSink = NOOP_SESSION_ARTIFACT_SINK,
    private readonly outcomeObserver: TranscriptionSessionOutcomeObserver = NOOP_SESSION_OUTCOME_OBSERVER,
    private readonly onboardingTry?: OnboardingTryCoordinator
  ) {}

  /** The capture service hands its take here once the device has drained and the release is recorded. */
  public submitSessionAudio(sessionId: string, wav: Buffer): void {
    this.admitAudio(sessionId, wav)
  }

  private admitAudio(sessionId: string, buffer: Uint8Array): void {
    const admission = claimSessionAudioBlob(this.sessionService, sessionId, buffer)
    if (admission === 'rejected') {
      console.warn(`[Session] Rejected stale/unexpected audio blob: ${sessionId}`)
      return
    }
    if (admission === 'oversized') {
      console.warn(`[Session] Rejected oversized audio blob before disk write`)
      void this.finishWithError(sessionId, {
        status: 'error',
        code: TranscriptionErrorCode.TRANSCRIPTION_FAILED,
        message: 'That dictation is too long, try again with a shorter phrase'
      })
      return
    }
    this.onboardingTry?.transcribing(sessionId)
    this.artifactSink.record({ phase: 'audio-blob-received' })
    void this.processAudio(sessionId, Buffer.from(buffer))
  }

  private async processAudio(sessionId: string, buffer: Buffer): Promise<void> {
    // Capture this before the first await so cancellation can reach every later
    // asynchronous boundary even after the session has reset to idle.
    const signal = this.sessionService.getAbortSignal(sessionId)
    if (!signal) return
    const { rawPath, convertedPath, transcriptPath } = createSessionAudioPaths(sessionId, tmpdir())
    const cleanupPaths = [rawPath, convertedPath, transcriptPath]

    try {
      // Owner-only: the recording may hold anything the person said.
      await fs.writeFile(rawPath, buffer, { flag: 'wx', mode: 0o600 })
      if (!this.isLive(sessionId, 'write')) return

      await this.audioService.convertAudioToWav16kHz(rawPath, convertedPath)
      this.artifactSink.record({ phase: 'audio-converted' })
      if (!this.isLive(sessionId, 'conversion')) return

      const hasAudio = await this.audioService.hasAudibleContent(convertedPath)
      this.artifactSink.record({ phase: 'audio-validated' })
      if (!this.isLive(sessionId, 'audibility')) return
      const microphoneDisconnected = this.isMicrophoneDisconnected(sessionId)
      if (microphoneDisconnected) this.onboardingTry?.releasedForRecoveredReview(sessionId)
      if (!hasAudio) {
        await this.finishWithWarning(sessionId, {
          status: 'warning',
          code: TranscriptionErrorCode.AUDIO_TOO_QUIET,
          message: microphoneDisconnected
            ? MICROPHONE_DISCONNECTED_EMPTY_MESSAGE
            : 'The recorded audio appears to be silent. Please check your microphone.'
        })
        return
      }

      const session = this.sessionService.getSession(sessionId)
      if (!session) return
      const transcript = await this.transcriptionService.transcribeAndRewrite(
        convertedPath,
        session.appInfo?.bundleId,
        { signal }
      )
      this.artifactSink.record({ phase: 'transcription-complete', actualText: transcript })
      if (!this.isLive(sessionId, 'transcription')) return

      if (!transcript || transcript === 'No speech detected') {
        await this.finishWithWarning(sessionId, {
          status: 'warning',
          code: TranscriptionErrorCode.NO_SPEECH_DETECTED,
          message: NO_SPEECH_MESSAGE
        })
        return
      }

      const resolvedAction = session.stopAction
      if (resolvedAction !== 'insert' && resolvedAction !== 'review') return

      const committedSession = this.sessionService.getSession(sessionId)
      if (!committedSession || !this.sessionService.beginFinalization(sessionId)) return
      // Whatever its destination, a newer finished dictation replaces one still waiting to insert.
      this.externalInsertAdapter.supersedePending?.()
      const tryMode = this.onboardingTry?.ownsSession(sessionId) ? this.onboardingTry.mode : null
      if (tryMode) this.onboardingTry?.finalizing(sessionId)
      this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_FINALIZING, { sessionId })

      if (tryMode) {
        const { hiddenAt } = await this.overlayController.requestExit(sessionId)
        if (tryMode === 'insert') {
          await this.externalInsertAdapter.insert({
            sessionId,
            text: transcript,
            notBefore: hiddenAt + 120
          })
          this.artifactSink.record({ phase: 'external-inserted' })
        }
        this.sessionService.complete(sessionId)
        this.windowManager.sendMessageToEditorOverlay(IpcChannels.TRANSCRIPTION_SUCCESS, {
          sessionId
        })
        this.onboardingTry?.succeeded(sessionId, transcript)
        this.outcomeObserver.completed(tryMode)
        return
      }

      let historyItemId: string | undefined
      const destination = resolveTranscriptionDestination(
        resolvedAction,
        committedSession.editorWasFocused,
        this.windowManager.isEditorWindowFocusedAndVisible()
      )
      if (destination !== 'focused-review-editor-insert') {
        if (destination === 'external-insert' && committedSession.editorWasFocused) {
          this.windowManager.closeEditorWindow()
        }
        try {
          historyItemId = (await this.historyService.addHistoryItem(transcript)).id
          this.windowManager.broadcastMessage(IpcChannels.HISTORY_UPDATED)
        } catch {
          console.error('[Session] History save failed')
        }
      }

      const { hiddenAt } = await this.overlayController.requestExit(sessionId)

      if (destination === 'review') {
        this.windowManager.createOrShowEditorWindow(transcript, historyItemId)
      } else {
        // The target field keeps focus throughout (non-activating panel), so the only
        // gate left is letting the overlay's hide settle before external insertion.
        const pasteNotBefore = hiddenAt + 120
        await this.externalInsertAdapter.insert({
          sessionId,
          text: transcript,
          notBefore: pasteNotBefore
        })
        this.artifactSink.record({ phase: 'external-inserted' })
        console.log(`[Session] ${sessionId} paste dispatched after exit timing gates`)
      }

      if (
        destination === 'review' &&
        committedSession.terminationReason === 'microphone-disconnected'
      ) {
        // Review already owns the recovered text. Keep the session in the
        // existing dismissible-message state so the overlay can explain why the
        // recording ended without embedding status text in the transcript.
        this.presentMicrophoneDisconnectedReviewMessage(sessionId)
        return
      }

      this.sessionService.complete(sessionId)
      this.windowManager.sendMessageToEditorOverlay(IpcChannels.TRANSCRIPTION_SUCCESS, {
        sessionId
      })
      this.outcomeObserver.completed(resolvedAction)
    } catch (error: unknown) {
      if (!this.sessionService.isCurrentAndNotCancelled(sessionId)) return
      if (error instanceof NoSpeechDetectedError) {
        await this.finishWithWarning(sessionId, {
          status: 'warning',
          code: TranscriptionErrorCode.NO_SPEECH_DETECTED,
          message: NO_SPEECH_MESSAGE
        })
        return
      }
      if (error instanceof PartialLocalTranscriptError) {
        await this.finishWithPartialTranscript(sessionId, error.partialTranscript)
        return
      }
      console.error('[Session] Processing failed')
      const response = toTranscriptionRecoveryResponse(error)
      this.artifactSink.record({ phase: 'processing-failed', errorCode: 'processing-failed' })
      await this.finishWithError(sessionId, response)
    } finally {
      await Promise.all(
        cleanupPaths.map(async (filePath) => {
          try {
            await fs.unlink(filePath)
          } catch (cleanupError) {
            if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
              console.error('[Session] Temporary file cleanup failed')
            }
          }
        })
      )
      this.artifactSink.record({ phase: 'cleanup-complete' })
    }
  }

  /**
   * Delivers what transcription managed to produce before its deadline expired.
   *
   * It always routes to Review, never to an external insert: text that stops
   * mid-sentence must be seen before it is used, and the previous behaviour of
   * discarding it lost the whole recording. Only the fixed `incomplete` flag
   * crosses the boundary; no provider output describes what went wrong.
   *
   * The transcript is delivered raw, deliberately. Cleaning and refinement run
   * inside the transcription service after a successful return, and this arrives
   * by way of a thrown carrier instead, so a rescued transcript reads rougher than
   * a complete one. That is the honest presentation: Review is where the user
   * repairs it, and the banner says it is unfinished.
   */
  private async finishWithPartialTranscript(sessionId: string, transcript: string): Promise<void> {
    const microphoneDisconnected = this.isMicrophoneDisconnected(sessionId)
    if (microphoneDisconnected) this.onboardingTry?.releasedForRecoveredReview(sessionId)
    if (this.onboardingTry?.ownsSession(sessionId) && !microphoneDisconnected) {
      await this.finishWithError(sessionId, {
        status: 'error',
        code: TranscriptionErrorCode.PROVIDER_TIMEOUT,
        message: 'Transcription took too long to finish.'
      })
      return
    }
    if (!this.sessionService.beginFinalization(sessionId)) return
    this.externalInsertAdapter.supersedePending?.()
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_FINALIZING, { sessionId })

    let historyItemId: string | undefined
    try {
      historyItemId = (await this.historyService.addHistoryItem(transcript)).id
      this.windowManager.broadcastMessage(IpcChannels.HISTORY_UPDATED)
    } catch {
      console.error('[Session] History save failed')
    }
    try {
      await this.overlayController.requestExit(sessionId)
      this.windowManager.createOrShowEditorWindow(transcript, historyItemId, true)
    } catch {
      // This runs from processAudio's catch block, so a rejection here has no
      // handler left and would strand the session in `finalizing`, blocking every
      // later recording. Fall back to the ordinary error presentation, and if even
      // that fails, terminate the session state outright.
      console.error('[Session] Partial transcript presentation failed')
      try {
        await this.finishWithError(sessionId, {
          status: 'error',
          code: TranscriptionErrorCode.TRANSCRIPTION_FAILED,
          message: historyItemId
            ? 'Review could not be opened. Your text was saved to History.'
            : 'Review could not be opened and the transcript was lost.'
        })
      } catch {
        this.sessionService.complete(sessionId)
      }
      return
    }
    if (microphoneDisconnected) {
      this.presentMicrophoneDisconnectedReviewMessage(sessionId)
      return
    }
    this.sessionService.complete(sessionId)
    this.windowManager.sendMessageToEditorOverlay(IpcChannels.TRANSCRIPTION_SUCCESS, { sessionId })
    this.outcomeObserver.completed('review')
  }

  private isMicrophoneDisconnected(sessionId: string): boolean {
    return (
      this.sessionService.getSession(sessionId)?.terminationReason === 'microphone-disconnected'
    )
  }

  private presentMicrophoneDisconnectedReviewMessage(sessionId: string): void {
    if (!this.sessionService.presentMessage(sessionId)) return
    this.overlayController.presentMessage(
      sessionId,
      'warning',
      MICROPHONE_DISCONNECTED_REVIEW_MESSAGE
    )
    this.outcomeObserver.completed('review')
  }

  private isLive(sessionId: string, boundary: string): boolean {
    const live = this.sessionService.isCurrentAndNotCancelled(sessionId)
    if (!live) console.log(`[Session] ${sessionId} suppressed after ${boundary}`)
    return live
  }

  private async finishWithWarning(
    sessionId: string,
    warning: TranscriptionWarningResponse
  ): Promise<void> {
    await this.finishWithMessage(
      sessionId,
      'warning',
      warning.message,
      warning.code,
      warning.code === TranscriptionErrorCode.AUDIO_TOO_SHORT ? 'AUDIO_TOO_SHORT' : 'AUDIO_EMPTY'
    )
  }

  private async finishWithError(
    sessionId: string,
    error: TranscriptionErrorResponse
  ): Promise<void> {
    await this.finishWithMessage(
      sessionId,
      'error',
      error.message,
      error.code,
      this.mapTryError(error.code)
    )
  }

  private async finishWithMessage(
    sessionId: string,
    level: 'error' | 'warning',
    text: string,
    code: TranscriptionErrorCode,
    tryCode: OnboardingTryErrorCode
  ): Promise<void> {
    const phase = this.sessionService.getSession(sessionId)?.phase
    if (phase === 'processing') {
      if (!this.sessionService.beginFinalization(sessionId)) return
      this.windowManager.sendMessageToEditorOverlay(IpcChannels.OVERLAY_FINALIZING, { sessionId })
    } else if (phase !== 'finalizing') {
      return
    }
    await this.overlayController.requestExit(sessionId)
    if (this.onboardingTry?.ownsSession(sessionId)) {
      this.sessionService.complete(sessionId)
      this.onboardingTry.failed(sessionId, tryCode)
      return
    }
    if (!this.sessionService.presentMessage(sessionId)) return
    this.outcomeObserver.failed(text)
    this.overlayController.presentMessage(sessionId, level, text, code)
  }

  private mapTryError(code: TranscriptionErrorCode): OnboardingTryErrorCode {
    if (code === TranscriptionErrorCode.MODEL_NOT_FOUND) return 'MODEL_INSTALL_FAILED'
    if (code === TranscriptionErrorCode.CONVERSION_FAILED) return 'AUDIO_CONVERSION_FAILED'
    if (code === TranscriptionErrorCode.PROVIDER_AUTH) return 'PROVIDER_AUTH'
    if (code === TranscriptionErrorCode.PROVIDER_BILLING) return 'PROVIDER_BILLING'
    if (code === TranscriptionErrorCode.PROVIDER_NETWORK) return 'PROVIDER_NETWORK'
    if (code === TranscriptionErrorCode.PROVIDER_TIMEOUT) return 'PROVIDER_TIMEOUT'
    if (code === TranscriptionErrorCode.AUDIO_TOO_SHORT) return 'AUDIO_TOO_SHORT'
    if (
      code === TranscriptionErrorCode.AUDIO_TOO_QUIET ||
      code === TranscriptionErrorCode.NO_SPEECH_DETECTED
    ) {
      return 'AUDIO_EMPTY'
    }
    return 'TRANSCRIPTION_FAILED'
  }
}
