import type {
  ITranscriptionProvider,
  TranscriptionModel,
  TranscriptionOptions
} from './providers/ITranscriptionProvider'
import { LocalWhisperProvider } from './providers/LocalWhisperProvider'
import { OpenAiTranscriptionProvider } from './providers/OpenAiTranscriptionProvider'
import type { SettingsService } from '../settings/SettingsService'
import type { SecureStorageService } from '../../services/SecureStorageService'
import { isOpenAiTranscriptionModel } from '../../../common/constants'
import type { ModelFileService } from '../../services/ModelFileService'

interface TranscriptionProviderManagerOptions {
  providers?: Iterable<[string, ITranscriptionProvider]>
  modelFileService?: ModelFileService
}

const RECOVERABLE_LOCAL_MODEL_IDS = new Set(['base.en', 'small.en', 'medium.en', 'base'])
const LOCAL_RECOVERY_ORDER = ['base.en', 'small.en', 'medium.en', 'base']

/**
 * Manages transcription providers
 * Phase 3: Manages local and OpenAI providers
 */
export class TranscriptionProviderManager {
  private providers: Map<string, ITranscriptionProvider> = new Map()

  constructor(
    private readonly settingsService: SettingsService,
    private secureStorageService?: SecureStorageService, // Required for OpenAI provider
    private readonly options: TranscriptionProviderManagerOptions = {}
  ) {
    if (options.providers) {
      this.providers = new Map(options.providers)
    } else {
      this.initializeProviders()
    }
  }

  private initializeProviders(): void {
    if (!this.options.modelFileService) {
      throw new Error('TranscriptionProviderManager requires the composed ModelFileService.')
    }

    const localProvider = new LocalWhisperProvider({
      modelFileService: this.options.modelFileService
    })

    this.providers.set('local', localProvider)
    console.log(
      '[TranscriptionProviderManager] Initialized local provider with dynamic model support'
    )

    // Phase 3: Initialize OpenAI provider
    if (this.secureStorageService) {
      const openaiProvider = new OpenAiTranscriptionProvider(this.settingsService)
      this.providers.set('openai', openaiProvider)
      console.log('[TranscriptionProviderManager] Initialized OpenAI provider')
    }
  }

  async getAllAvailableModels(): Promise<TranscriptionModel[]> {
    const allModels: TranscriptionModel[] = []

    for (const [providerName, provider] of this.providers.entries()) {
      const models = await provider.getAvailableModels()
      const availableCount = models.filter((m) => m.available).length
      console.log(
        `[TranscriptionProviderManager] ${providerName}: ${availableCount}/${models.length} models available`
      )
      allModels.push(...models)
    }

    return allModels
  }

  async transcribe(
    modelId: string,
    audioFilePath: string,
    options?: TranscriptionOptions
  ): Promise<string> {
    const { provider, actualModelId } = await this.getProviderForModel(modelId)

    if (!provider) {
      // Stable and sanitized so TranscriptionRecovery turns an unavailable selection into
      // model guidance instead of the generic transcription failure.
      throw new Error('The selected transcription model is not available.')
    }

    try {
      return await provider.transcribe(audioFilePath, actualModelId, options)
    } catch (error) {
      console.error('[TranscriptionProviderManager] Transcription failed')

      throw error
    }
  }

  async getProviderForModel(
    modelId: string
  ): Promise<{ provider: ITranscriptionProvider | null; actualModelId: string }> {
    // A cloud selection is an explicit user choice. Never route it through a local model:
    // a missing key or cloud failure must be visible to the user rather than changing engines.
    if (isOpenAiTranscriptionModel(modelId)) {
      const provider = this.providers.get('openai') || null
      if (!provider || !(await this.isModelAvailable(modelId))) {
        return { provider: null, actualModelId: modelId }
      }
      return { provider, actualModelId: modelId }
    }

    if (await this.isModelAvailable(modelId)) {
      return this.localRoute(modelId)
    }

    // A known local selection can become absent after an interrupted install, a legacy profile,
    // or manual model cleanup. Recover only in that narrow case, and only to another installed
    // local model. Unknown selections and every cloud selection remain explicit errors.
    if (!RECOVERABLE_LOCAL_MODEL_IDS.has(modelId)) {
      return { provider: null, actualModelId: modelId }
    }

    const fallbackModelId = await this.findInstalledLocalFallback()
    return fallbackModelId
      ? this.localRoute(fallbackModelId)
      : { provider: null, actualModelId: modelId }
  }

  /**
   * Reinitialize providers (useful for settings changes)
   */
  reinitializeProviders(): void {
    console.log('[TranscriptionProviderManager] Reinitializing providers')
    this.providers.clear()
    this.initializeProviders()
  }

  /**
   * Check if a specific model is available and configured
   */
  async isModelAvailable(modelId: string): Promise<boolean> {
    // For this method, we don't want fallback - we want to check the specific model
    const provider = this.getProviderForModelDirect(modelId)
    if (!provider) {
      return false
    }

    const models = await provider.getAvailableModels()
    const model = models.find((m) => m.id === modelId)
    return model?.available ?? false
  }

  /**
   * Direct provider lookup without fallback (for internal use)
   */
  private getProviderForModelDirect(modelId: string): ITranscriptionProvider | null {
    // Route to appropriate provider based on model type
    if (isOpenAiTranscriptionModel(modelId)) {
      return this.providers.get('openai') || null
    }

    // English Whisper models offered by Settings (base.en, small.en, medium.en)
    if (modelId.endsWith('.en') || modelId === 'base') {
      return this.providers.get('local') || null
    }

    // Default to local for unrecognized models
    return this.providers.get('local') || null
  }

  private localRoute(modelId: string): {
    provider: ITranscriptionProvider | null
    actualModelId: string
  } {
    return {
      provider: this.providers.get('local') || null,
      actualModelId: modelId
    }
  }

  private async findInstalledLocalFallback(): Promise<string | null> {
    const localProvider = this.providers.get('local')
    if (!localProvider) return null

    const availableModelIds = new Set(
      (await localProvider.getAvailableModels())
        .filter((model) => model.provider === 'local' && model.available)
        .map((model) => model.id)
    )
    return LOCAL_RECOVERY_ORDER.find((modelId) => availableModelIds.has(modelId)) ?? null
  }
}
