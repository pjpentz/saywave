/**
 * Supported AI provider types for text improvement
 */
export type AiProviderType = 'openai'

/**
 * Interface for AI text editing providers
 * Defines the contract that all AI providers must implement
 */
export interface IAiEditingProvider {
  /** The type of AI provider */
  readonly type: AiProviderType

  /**
   * Applies an AI improvement prompt to the given text
   * @param originalText - The text to improve
   * @param prompt - The prompt/instructions for improvement
   * @param apiKey - The provider's API key
   * @param modelName - (Optional) Model name for providers that support it
   * @returns The improved text
   */
  applyPrompt(
    originalText: string,
    prompt: string,
    apiKey: string,
    modelName?: string
  ): Promise<string>

  /**
   * Verifies if the provided API key is valid
   * @param apiKey - The API key to verify
   * @returns True if the key is valid, false otherwise
   */
  verifyApiKey(apiKey: string): Promise<boolean>
}
