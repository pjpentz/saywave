import { ipcMain } from 'electron'

import { IpcChannels } from '../../../common/ipcEvents'
import {
  isSettingsTranscriptionModelId,
  isSettingsWhisperModelId,
  type SettingsModelOperationResult,
  type SettingsModelRevealResult,
  type SettingsModelSnapshot
} from '../../../common/types/settingsModels'
import type { WindowManager } from '../../services/WindowManager'
import type { SettingsModelService } from './SettingsModelService'

/** Full-app-only model management over the durable install-job service. */
export class SettingsModelIpcHandlers {
  private readonly handleChanged = (snapshot: SettingsModelSnapshot): void => {
    const fullApp = this.windowManager.getFullAppWindow()
    if (fullApp && !fullApp.isDestroyed()) {
      fullApp.webContents.send(IpcChannels.SETTINGS_MODELS_CHANGED, snapshot)
    }
  }

  public constructor(
    private readonly models: SettingsModelService,
    private readonly windowManager: WindowManager
  ) {}

  public register(): void {
    this.models.on('changed', this.handleChanged)
    ipcMain.handle(IpcChannels.GET_SETTINGS_MODELS, async (event) => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return await this.models.reconcileUnavailableSelection()
    })
    ipcMain.handle(IpcChannels.START_SETTINGS_MODEL_INSTALL, async (event, modelId: unknown) => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return isSettingsWhisperModelId(modelId)
        ? await this.models.start(modelId)
        : await this.invalidModelResult()
    })
    ipcMain.handle(IpcChannels.RETRY_SETTINGS_MODEL_INSTALL, async (event, modelId: unknown) => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return isSettingsWhisperModelId(modelId)
        ? await this.models.retry(modelId)
        : await this.invalidModelResult()
    })
    ipcMain.handle(IpcChannels.UNINSTALL_SETTINGS_MODEL, async (event, modelId: unknown) => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return isSettingsWhisperModelId(modelId)
        ? await this.models.uninstall(modelId)
        : await this.invalidModelResult()
    })
    ipcMain.handle(
      IpcChannels.SELECT_SETTINGS_TRANSCRIPTION_MODEL,
      async (event, modelId: unknown) => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        return isSettingsTranscriptionModelId(modelId)
          ? await this.models.select(modelId)
          : await this.invalidModelResult()
      }
    )
    ipcMain.handle(
      IpcChannels.REVEAL_SETTINGS_MODEL,
      async (event, modelId: unknown): Promise<SettingsModelRevealResult> => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        if (!isSettingsWhisperModelId(modelId)) {
          return {
            status: 'error',
            code: 'INVALID_MODEL',
            message: 'That transcription model is not supported.'
          }
        }
        return await this.models.reveal(modelId)
      }
    )
  }

  public dispose(): void {
    this.models.off('changed', this.handleChanged)
    ipcMain.removeHandler(IpcChannels.GET_SETTINGS_MODELS)
    ipcMain.removeHandler(IpcChannels.START_SETTINGS_MODEL_INSTALL)
    ipcMain.removeHandler(IpcChannels.RETRY_SETTINGS_MODEL_INSTALL)
    ipcMain.removeHandler(IpcChannels.UNINSTALL_SETTINGS_MODEL)
    ipcMain.removeHandler(IpcChannels.SELECT_SETTINGS_TRANSCRIPTION_MODEL)
    ipcMain.removeHandler(IpcChannels.REVEAL_SETTINGS_MODEL)
  }

  private async invalidModelResult(): Promise<SettingsModelOperationResult> {
    return {
      status: 'error',
      code: 'INVALID_MODEL',
      message: 'That transcription model is not supported.',
      snapshot: await this.models.getSnapshot()
    }
  }
}
