import { ipcMain } from 'electron'

import { IpcChannels } from '../../../common/ipcEvents'
import { isApiKeyPayload } from '../../../common/rendererPayloadValidation'
import type { SettingsOpenAiCredentialResult } from '../../../common/types/settingsCredential'
import type { WindowManager } from '../../services/WindowManager'
import type { SettingsOpenAiCredentialService } from './SettingsOpenAiCredentialService'

/** Settings credential operations expose metadata only and never read a stored secret. */
export class SettingsOpenAiCredentialIpcHandlers {
  public constructor(
    private readonly credentials: SettingsOpenAiCredentialService,
    private readonly windowManager: WindowManager,
    private readonly onCredentialChanged: () => void
  ) {}

  public register(): void {
    ipcMain.handle(IpcChannels.GET_SETTINGS_OPENAI_CREDENTIAL, (event) => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return this.credentials.getSnapshot()
    })
    ipcMain.handle(
      IpcChannels.VALIDATE_SAVE_SETTINGS_OPENAI_KEY,
      async (event, apiKey: unknown): Promise<SettingsOpenAiCredentialResult> => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        if (!isApiKeyPayload(apiKey)) {
          return {
            status: 'error',
            code: 'INVALID_KEY',
            message: 'Enter a valid OpenAI API key.',
            retryable: true,
            selectField: true,
            snapshot: this.credentials.getSnapshot()
          }
        }
        const result = await this.credentials.validateAndSave(apiKey)
        this.publish(result.snapshot)
        this.onCredentialChanged()
        return result
      }
    )
    ipcMain.handle(
      IpcChannels.DELETE_SETTINGS_OPENAI_KEY,
      async (event): Promise<SettingsOpenAiCredentialResult> => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        const result = await this.credentials.delete()
        this.publish(result.snapshot)
        this.onCredentialChanged()
        return result
      }
    )
  }

  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.GET_SETTINGS_OPENAI_CREDENTIAL)
    ipcMain.removeHandler(IpcChannels.VALIDATE_SAVE_SETTINGS_OPENAI_KEY)
    ipcMain.removeHandler(IpcChannels.DELETE_SETTINGS_OPENAI_KEY)
  }

  private publish(snapshot: ReturnType<SettingsOpenAiCredentialService['getSnapshot']>): void {
    const fullApp = this.windowManager.getFullAppWindow()
    if (fullApp && !fullApp.isDestroyed()) {
      fullApp.webContents.send(IpcChannels.SETTINGS_OPENAI_CREDENTIAL_CHANGED, snapshot)
    }
  }
}
