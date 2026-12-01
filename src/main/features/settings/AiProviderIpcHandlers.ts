import { ipcMain } from 'electron'
import { IpcChannels } from '../../../common/ipcEvents'
import { AiProviderManager } from './AiProviderManager'
import {
  requireTrustedOnboardingRenderer,
  type OnboardingIpcSenderAuthorizer
} from '../../services/RendererSecurity'
import { isApiKeyPayload } from '../../../common/rendererPayloadValidation'
import type { ValidateAndSaveOpenAiKeyResult } from '../../../common/types/onboarding'

/**
 * Handles IPC communication for AI provider operations
 */
export class AiProviderIpcHandlers {
  constructor(
    private readonly aiProviderManager: AiProviderManager,
    private readonly senderAuthorizer: OnboardingIpcSenderAuthorizer
  ) {}

  /**
   * Register all AI provider-related IPC handlers
   */
  public register(): void {
    this.registerOnboardingOpenAiKey()
  }

  /**
   * Unregister all AI provider-related IPC handlers
   */
  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.VALIDATE_SAVE_ONBOARDING_OPENAI_KEY)
  }

  private registerOnboardingOpenAiKey(): void {
    ipcMain.handle(
      IpcChannels.VALIDATE_SAVE_ONBOARDING_OPENAI_KEY,
      async (event, apiKey: unknown): Promise<ValidateAndSaveOpenAiKeyResult> => {
        requireTrustedOnboardingRenderer(this.senderAuthorizer, event)
        if (!isApiKeyPayload(apiKey)) {
          return {
            status: 'error',
            code: 'INVALID_KEY',
            message: 'Enter a valid OpenAI API key.',
            selectField: true,
            retryable: true
          }
        }
        return await this.aiProviderManager.validateAndSaveOpenAiKey(apiKey)
      }
    )
  }
}
