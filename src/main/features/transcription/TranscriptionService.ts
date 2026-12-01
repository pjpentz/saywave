import type { SettingsService } from '../settings/SettingsService'
import type { AiProviderManager } from '../settings/AiProviderManager'
import type { SecureStorageService } from '../../services/SecureStorageService'
import type { Prompt } from '../../../common/types/prompts'
import type { TranscriptionModel, TranscriptionOptions } from './providers/ITranscriptionProvider'
import { SettingsKeys } from '../../../common/ipcEvents'
import {
  DEFAULT_OPENAI_REFINEMENT_MODEL,
  OPENAI_TRANSCRIPTION_MODEL
} from '../../../common/constants'
import { cleanTranscript } from './TranscriptCleaner'
import { TranscriptionProviderManager } from './TranscriptionProviderManager'

/**
 * Main process service for handling transcription
 * Delegates transcription to the selected provider.
 */
export class TranscriptionService {
  private providerManager: TranscriptionProviderManager
  private settingsService: SettingsService
  private aiProviderManager: AiProviderManager

  /**
   * Initializes the transcription service
   * @param settingsService - The settings service for prompt access
   * @param aiProviderManager - The AI provider manager for improvement
   * @param secureStorageService - The secure storage service for API keys (Phase 3)
   */
  constructor(
    settingsService: SettingsService,
    aiProviderManager: AiProviderManager,
    private readonly secureStorageService?: SecureStorageService, // Phase 3: Added for OpenAI provider
    providerManager?: TranscriptionProviderManager
  ) {
    this.settingsService = settingsService
    this.aiProviderManager = aiProviderManager
    this.providerManager =
      providerManager || new TranscriptionProviderManager(settingsService, secureStorageService)

    console.log(`TranscriptionService: Initialized with provider manager`)
  }

  /**
   * Check if the specified model has an available provider
   */
  async hasAvailableProvider(modelId: string): Promise<boolean> {
    const { provider } = await this.providerManager.getProviderForModel(modelId)
    return provider !== null
  }

  /** Checks only the selected provider so local recording readiness never opens cloud secrets. */
  async hasAvailableSelectedModel(): Promise<boolean> {
    const selected = this.settingsService.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL)
    const modelId = typeof selected === 'string' ? selected : 'base.en'
    if (modelId === OPENAI_TRANSCRIPTION_MODEL) {
      return this.settingsService.getApiKeyStatus('openai') === 'configured'
    }
    return await this.providerManager.isModelAvailable(modelId)
  }

  /**
   * Transcribe audio file - now delegates to provider manager
   * Uses the active transcription model from settings
   */
  async transcribe(audioFilePath: string, options?: TranscriptionOptions): Promise<string> {
    void audioFilePath
    console.log('TranscriptionService: Starting transcription')

    // Get the active transcription model from settings (same logic as transcribeAndRewrite)
    const modelId =
      this.settingsService.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) || 'base.en'
    console.log(`TranscriptionService: Using model: ${modelId}`)

    try {
      return await this.providerManager.transcribe(modelId, audioFilePath, options)
    } catch (error) {
      console.error('TranscriptionService: Provider transcription failed')
      throw error
    }
  }

  /**
   * Transcribe and optionally rewrite using the selected provider.
   */
  async transcribeAndRewrite(
    audioFilePath: string,
    bundleId?: string,
    options?: TranscriptionOptions
  ): Promise<string> {
    const operation = (): Promise<string> =>
      this.transcribeAndRewriteWithinSecretScope(audioFilePath, bundleId, options)
    return this.secureStorageService
      ? this.secureStorageService.withSecretReadScope(operation)
      : operation()
  }

  private async transcribeAndRewriteWithinSecretScope(
    audioFilePath: string,
    bundleId?: string,
    options?: TranscriptionOptions
  ): Promise<string> {
    // Get the raw transcript (already uses the correct model from settings)
    let transcript = await this.transcribe(audioFilePath, options)

    // Get the active model to determine provider capabilities
    const modelId =
      this.settingsService.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) || 'base.en'
    if (!transcript || transcript === 'No speech detected') {
      return transcript
    }

    // Get the configured provider for optional refinement.
    const { provider } = await this.providerManager.getProviderForModel(modelId as string)
    if (!provider) {
      throw new Error('The selected transcription model is not available.')
    }

    // Apply cleaning if provider requires it
    if (provider.requiresCleaning()) {
      console.log('[TranscriptionService] Applying post-processing to transcript')
      transcript = cleanTranscript(transcript)
    } else {
      console.log('[TranscriptionService] Skipping post-processing')
    }

    // Apply AI improvement if provider requires it (Phase 2: always true for local)
    if (!provider.requiresAiImprovement()) {
      console.log('[TranscriptionService] Skipping AI improvement for high-quality provider')
      return transcript
    }

    // Use the active transcription prompt set by the UI
    let selectedPrompt: Prompt | undefined = undefined

    // Get the active transcription prompt from UI (this represents what's currently displayed)
    const activePromptId = this.settingsService.getSetting(
      SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID
    )

    if (activePromptId === null) {
      // UI explicitly shows "No Refinement"
      console.log('[TranscriptionService] Active prompt is "No Refinement", skipping AI processing')
      return transcript
    } else if (activePromptId && typeof activePromptId === 'string') {
      const prompts = this.settingsService.getPrompts()
      selectedPrompt = prompts.find((p) => p.id === activePromptId)
      if (selectedPrompt) {
        console.log('[TranscriptionService] Using active UI prompt')
      }
    }

    if (!selectedPrompt) {
      console.log('TranscriptionService: No prompt selected, skipping rewrite.')
      return transcript
    }

    // A cancelled dictation must not send its transcript on to the refinement model.
    if (options?.signal?.aborted) return transcript

    console.log('[TranscriptionService] Applying selected refinement prompt')
    void bundleId

    try {
      // Try to rewrite using the AI provider
      if (typeof selectedPrompt.text === 'string') {
        const improved = await this.aiProviderManager.applyInteractivePrompt(
          transcript,
          selectedPrompt.text,
          selectedPrompt.model ?? DEFAULT_OPENAI_REFINEMENT_MODEL
        )
        if (improved && typeof improved === 'string') {
          console.log('TranscriptionService: Transcript rewritten by AI provider.')
          return improved
        }
      }
      return transcript
    } catch {
      console.warn('TranscriptionService: AI rewrite failed or provider not configured')
      return transcript
    }
  }

  /**
   * Get available transcription models from all providers
   * Phase 4: Added for UI model selection
   */
  async getAvailableModels(): Promise<TranscriptionModel[]> {
    return await this.providerManager.getAllAvailableModels()
  }
}
