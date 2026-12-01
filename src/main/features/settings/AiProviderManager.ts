import type { AiProviderType, IAiEditingProvider } from '../../../common/types/aiProviders'
import { ApiKeyErrorCode, API_KEY_NAMES } from '../../../common/constants'
import { SecureStorageService } from '../../services/SecureStorageService'
import { SettingsService } from './SettingsService'
import { OpenAiProvider } from './providers/OpenAiProvider'
import { SettingsKeys } from '../../../common/ipcEvents'
import type {
  OpenAiValidationErrorCode,
  ValidateAndSaveOpenAiKeyResult
} from '../../../common/types/onboarding'
import { OPENAI_TRANSCRIPTION_MODEL } from '../../../common/constants'
import {
  classifyOpenAiValidationError,
  normalizeOpenAiApiKey,
  OpenAiKeyValidationError
} from './providers/OpenAiProvider'

/**
 * The single credential copy table. Settings, the Transforms modal, and onboarding all render the
 * message carried on the result, so a code has one sentence everywhere. INVALID_KEY names the
 * usual cause because a rejected key is far more often mistyped or mis-pasted than revoked, and a
 * key whose shape no request can carry is reported through the same code.
 */
export const OPENAI_VALIDATION_FAILURES: Record<
  OpenAiValidationErrorCode,
  Omit<Extract<ValidateAndSaveOpenAiKeyResult, { status: 'error' }>, 'status' | 'code'>
> = {
  INVALID_KEY: {
    message:
      'That API key was not accepted. Check for a stray space or an extra character copied with the key, then try again.',
    selectField: true,
    retryable: true
  },
  NO_NETWORK: {
    message: 'OpenAI could not be reached. Check your connection and try again.',
    selectField: false,
    retryable: true
  },
  BILLING_ERROR: {
    message: 'OpenAI reported a billing problem for this account.',
    selectField: false,
    retryable: true
  },
  TIMEOUT: {
    message: 'OpenAI took too long to respond. Try again.',
    selectField: false,
    retryable: true
  },
  PROVIDER_UNAVAILABLE: {
    message: 'OpenAI validation is temporarily unavailable. Try again.',
    selectField: false,
    retryable: true
  },
  KEYCHAIN_SAVE_FAILED: {
    message: 'The key was accepted but could not be saved to your keychain.',
    selectField: false,
    retryable: true
  }
}

export interface AiProviderManagerOptions {
  /** Test seam for deterministic provider verification without network access. */
  providers?: ReadonlyArray<readonly [AiProviderType, IAiEditingProvider]>
}

/**
 * Service for managing AI text improvement providers
 * Handles provider selection, API key management, and text improvement operations
 */
export class AiProviderManager {
  private readonly providers: Map<AiProviderType, IAiEditingProvider>

  constructor(
    private readonly settingsService: SettingsService,
    _secureStorageService: SecureStorageService,
    options: AiProviderManagerOptions = {}
  ) {
    // Initialize providers map
    this.providers = new Map(options.providers ?? [['openai', new OpenAiProvider()]])
  }

  /**
   * Gets the API key for a specific provider
   * @param providerType The provider type
   * @returns The API key if found
   * @throws Error if provider type is invalid or key not found
   */
  private async _getApiKey(providerType: AiProviderType): Promise<string> {
    const keyName = API_KEY_NAMES[providerType]
    // This is reached only by an explicit verification or a real provider operation. Status
    // rendering must use the non-secret SettingsService metadata instead.
    const apiKey = await this.settingsService.getApiKey(keyName)

    if (!apiKey) {
      throw new Error(ApiKeyErrorCode.KEY_NOT_FOUND)
    }

    return apiKey
  }

  /**
   * Applies an interactive improvement prompt to text using the appropriate provider
   * @param originalText The text to improve
   * @param userInstructions User's improvement instructions
   * @param modelName Optional specific model name to use
   * @returns Improved text
   * @throws Error if no provider configured or improvement fails
   */
  async applyInteractivePrompt(
    originalText: string,
    userInstructions: string,
    modelName?: string
  ): Promise<string> {
    console.log(`[AiProviderManager] applyInteractivePrompt called with modelName: ${modelName}`)

    const type: AiProviderType = 'openai'
    const provider = this.providers.get(type)
    if (!provider) {
      throw new Error('The selected text improvement provider is not available.')
    }

    const apiKey = await this._getApiKey(type)
    const prompt = `Rewrite the following text according to these instructions: ${userInstructions}`

    const openaiModelName =
      modelName || this.settingsService.getSetting(SettingsKeys.OPENAI_MODEL_NAME)
    console.log(`[AiProviderManager] Using OpenAI provider with model: ${openaiModelName}`)
    return provider.applyPrompt(originalText, prompt, apiKey, openaiModelName)
  }

  /**
   * Verifies an API key for a specific provider
   * @param providerType The provider type
   * @param apiKey The API key to verify
   * @returns true if valid, false if invalid
   * @throws Error for other verification issues
   */
  async verifyApiKey(providerType: AiProviderType, apiKey: string): Promise<boolean> {
    const provider = this.providers.get(providerType)
    if (!provider) {
      throw new Error('The selected text improvement provider is not available.')
    }

    return provider.verifyApiKey(apiKey)
  }

  /**
   * Shared credential mutation: verify a supplied key and persist it without choosing a provider
   * or transcription model. Settings calls this path so opening or replacing a key never changes
   * the user's selected runtime.
   */
  public async validateAndStoreOpenAiKey(apiKey: string): Promise<ValidateAndSaveOpenAiKeyResult> {
    // Shape is checked in main before any request so a mistyped key is never reported as an
    // unavailable service, and so the stored key is exactly the key that was validated.
    const key = normalizeOpenAiApiKey(apiKey)
    if (!key) return this.validationFailure('INVALID_KEY')

    const provider = this.providers.get('openai')
    if (!provider) return this.validationFailure('PROVIDER_UNAVAILABLE')

    try {
      const valid = await provider.verifyApiKey(key)
      if (!valid) return this.validationFailure('INVALID_KEY')
    } catch (error) {
      const code =
        error instanceof OpenAiKeyValidationError
          ? error.code
          : classifyOpenAiValidationError(error)
      return this.validationFailure(code)
    }

    try {
      await this.settingsService.saveApiKey(API_KEY_NAMES.openai, key)
      return { status: 'success' }
    } catch {
      return this.validationFailure('KEYCHAIN_SAVE_FAILED')
    }
  }

  /** Explicit onboarding action: a verified key deliberately chooses cloud transcription. */
  public async validateAndSaveOpenAiKey(apiKey: string): Promise<ValidateAndSaveOpenAiKeyResult> {
    const result = await this.validateAndStoreOpenAiKey(apiKey)
    if (result.status === 'error') return result

    try {
      this.settingsService.setSetting(
        SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL,
        OPENAI_TRANSCRIPTION_MODEL
      )
      return result
    } catch {
      return this.validationFailure('KEYCHAIN_SAVE_FAILED')
    }
  }

  private validationFailure(code: OpenAiValidationErrorCode): ValidateAndSaveOpenAiKeyResult {
    return { status: 'error', code, ...OPENAI_VALIDATION_FAILURES[code] }
  }
}
