/**
 * Constants for secure storage keys
 * Used to store API keys in the system keychain
 */
export const API_KEY_NAMES = {
  openai: 'apiKey_openai'
} as const

/**
 * Type for API key names
 * Used for type-safe access to API key storage
 */
export type ApiKeyName = (typeof API_KEY_NAMES)[keyof typeof API_KEY_NAMES]

/**
 * Error codes for API key operations
 */
export enum ApiKeyErrorCode {
  KEY_NOT_FOUND = 'KEY_NOT_FOUND',
  KEY_INVALID = 'KEY_INVALID',
  STORAGE_ERROR = 'STORAGE_ERROR'
}

/** Reasoning effort Saywave requests for a refinement model. */
export type OpenAiRefinementReasoningEffort = 'none' | 'low'

/**
 * OpenAI models intentionally exposed by Saywave for transcript refinement.
 * Keep this list small so the UI reflects product roles instead of the full API catalog.
 *
 * Refinement should be predictable and fast, so each model runs at the lowest reasoning effort it
 * accepts. GPT-6 Luna and GPT-6 Sol accept "none". GPT-6.1 Sol rejects "none", so it uses "low";
 * sending "none" to it fails every refinement request.
 */
export const OPENAI_REFINEMENT_MODELS = [
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',
    reasoningEffort: 'none'
  },
  {
    id: 'gpt-6-sol',
    label: 'GPT-6 Sol',
    reasoningEffort: 'none'
  },
  {
    id: 'gpt-6.1-sol',
    label: 'GPT-6.1 Sol',
    reasoningEffort: 'low'
  }
] as const satisfies readonly {
  id: string
  label: string
  reasoningEffort: OpenAiRefinementReasoningEffort
}[]

export const DEFAULT_OPENAI_REFINEMENT_MODEL = OPENAI_REFINEMENT_MODELS[0].id

/** Recommended OpenAI model for completed audio-file transcription. */
export const OPENAI_TRANSCRIPTION_MODEL = 'gpt-transcribe' as const

export function isOpenAiTranscriptionModel(modelId: string): boolean {
  return modelId === OPENAI_TRANSCRIPTION_MODEL
}
