import { IpcMain } from 'electron'
import { ModelDownloadService } from '../../services/ModelDownloadService'
import { IpcChannels, ModelManagementResponse } from '../../../common/ipcEvents'
import {
  requireTrustedOnboardingRenderer,
  type IpcSenderEventLike,
  type OnboardingIpcSenderAuthorizer
} from '../../services/RendererSecurity'
import {
  isOnboardingWhisperModelId,
  type ModelInstallJobSnapshot,
  type OnboardingWhisperModelId,
  type StartModelInstallResult
} from '../../../common/types/onboarding'
import type { ModelInstallJobService } from './ModelInstallJobService'
import { SafeLogger } from '../../services/SafeLogger'

const logger = new SafeLogger('Models')

/**
 * Model installs are driven from the Settings surface of the full-app window and from the
 * onboarding window, so cancellation authorizes exactly those two senders. The overlay and the
 * editor never manage models and must not reach this boundary.
 */
export interface ModelManagementIpcSenderAuthorizer extends OnboardingIpcSenderAuthorizer {
  assertTrustedOnboardingOrFullAppRenderer(event: IpcSenderEventLike): void
}

/** Mirrors RendererSecurity's require* helpers: throw generically, leak no renderer identity. */
function requireTrustedOnboardingOrFullAppRenderer(
  authorizer: ModelManagementIpcSenderAuthorizer,
  event: IpcSenderEventLike
): void {
  authorizer.assertTrustedOnboardingOrFullAppRenderer(event)
}

export class ModelManagementIpcHandlers {
  private downloadService: ModelDownloadService
  private readonly installJobService?: ModelInstallJobService
  private readonly emitOnboardingJob?: (snapshot: ModelInstallJobSnapshot) => void

  constructor(
    private ipcMain: IpcMain,
    private readonly senderAuthorizer: ModelManagementIpcSenderAuthorizer,
    services: {
      downloadService: ModelDownloadService
      installJobService?: ModelInstallJobService
      emitOnboardingJob?: (snapshot: ModelInstallJobSnapshot) => void
    }
  ) {
    this.downloadService = services.downloadService
    this.installJobService = services.installJobService
    this.emitOnboardingJob = services.emitOnboardingJob
    this.setupEventListeners()
  }

  register(): void {
    logger.info('handlers-registering')

    this.ipcMain.handle(
      IpcChannels.START_ONBOARDING_MODEL_INSTALL,
      async (event, modelName: unknown): Promise<StartModelInstallResult> => {
        requireTrustedOnboardingRenderer(this.senderAuthorizer, event)
        if (!isOnboardingWhisperModelId(modelName)) {
          return {
            status: 'error',
            code: 'INSTALL_FAILED',
            message: 'The requested onboarding model is not supported.'
          }
        }
        if (!this.installJobService) {
          return {
            status: 'error',
            code: 'INSTALL_FAILED',
            message: 'Model installation is temporarily unavailable.'
          }
        }
        return await this.installJobService.start(modelName)
      }
    )

    // Cancel an in-flight model install.
    this.ipcMain.handle(
      IpcChannels.CANCEL_MODEL_DOWNLOAD,
      async (event, modelName: unknown): Promise<ModelManagementResponse<boolean>> => {
        requireTrustedOnboardingOrFullAppRenderer(this.senderAuthorizer, event)
        if (!isOnboardingWhisperModelId(modelName)) return this.invalidModelResponse()
        try {
          const cancelled = await this.cancelInstall(modelName)

          return {
            status: 'success',
            data: cancelled,
            message: cancelled
              ? `Cancelled download for ${modelName}`
              : `No active download found for ${modelName}`
          }
        } catch {
          console.error('[ModelManagementIpcHandlers] Download cancellation failed')
          return {
            status: 'error',
            code: 'DOWNLOAD_CANCELLED',
            message: `Failed to cancel download for ${modelName}`,
            errorDetails: undefined
          }
        }
      }
    )

    logger.info('handlers-registered')
  }

  /**
   * The install job owns cancellation: its sticky flag is honored through the install phase, so a
   * cancel that arrives after the transfer still prevents activation. The download service is only
   * a fallback for compositions that run without the job service.
   */
  private async cancelInstall(modelId: OnboardingWhisperModelId): Promise<boolean> {
    if (this.installJobService) return await this.installJobService.cancel(modelId)
    return await this.downloadService.cancelDownload(modelId)
  }

  private invalidModelResponse(): ModelManagementResponse<never> {
    return {
      status: 'error',
      code: 'MODEL_NOT_FOUND',
      message: 'The requested model is not supported'
    }
  }

  dispose(): void {
    logger.info('handlers-disposing')

    // Remove all handlers
    this.ipcMain.removeHandler(IpcChannels.START_ONBOARDING_MODEL_INSTALL)
    this.ipcMain.removeHandler(IpcChannels.CANCEL_MODEL_DOWNLOAD)

    // Remove event listeners
    this.installJobService?.dispose()
    this.downloadService.removeAllListeners()

    // Cleanup temp files
    this.downloadService
      .cleanupTempFiles()
      .catch(() => console.error('[ModelManagementIpcHandlers] Temporary-file cleanup failed'))

    logger.info('handlers-disposed')
  }

  private setupEventListeners(): void {
    this.installJobService?.on('changed', (snapshot: ModelInstallJobSnapshot) => {
      this.emitOnboardingJob?.(snapshot)
    })
  }
}
