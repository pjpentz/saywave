import type {
  SettingsOpenAiCredentialResult,
  SettingsOpenAiCredentialSnapshot
} from '../../../common/types/settingsCredential'
import { API_KEY_NAMES } from '../../../common/constants'
import type { AiProviderManager } from './AiProviderManager'
import type { SettingsService } from './SettingsService'

/**
 * Settings-only OpenAI credential surface. Snapshots intentionally consult persisted metadata
 * rather than Keychain. Saving a key never chooses a provider or transcription model. Deleting a
 * key asks Settings to restore a usable transcription selection when cloud is no longer available.
 */
export class SettingsOpenAiCredentialService {
  public constructor(
    private readonly aiProviders: AiProviderManager,
    private readonly settings: SettingsService,
    private readonly afterKeyDeleted?: () => Promise<unknown>
  ) {}

  public getSnapshot(): SettingsOpenAiCredentialSnapshot {
    return {
      status: this.settings.getApiKeyStatus('openai'),
      hint: this.settings.getOpenAiKeyHint()
    }
  }

  public async validateAndSave(apiKey: string): Promise<SettingsOpenAiCredentialResult> {
    const result = await this.aiProviders.validateAndStoreOpenAiKey(apiKey)
    const snapshot = this.getSnapshot()
    if (result.status === 'success') return { status: 'success', snapshot }
    return { ...result, snapshot }
  }

  public async delete(): Promise<SettingsOpenAiCredentialResult> {
    try {
      // Keychain reports false when no matching item exists. The requested end state (no stored
      // credential) is still achieved, and no read is needed to distinguish that benign case.
      await this.settings.deleteApiKey(API_KEY_NAMES.openai)
      try {
        await this.afterKeyDeleted?.()
      } catch {
        // The key is already gone. Settings GET retries selection heal if this notify fails.
      }
      const snapshot = this.getSnapshot()
      return { status: 'success', snapshot }
    } catch {
      return {
        status: 'error',
        code: 'KEYCHAIN_DELETE_FAILED',
        message: 'The saved API key could not be removed from your keychain.',
        retryable: true,
        selectField: false,
        snapshot: this.getSnapshot()
      }
    }
  }
}
