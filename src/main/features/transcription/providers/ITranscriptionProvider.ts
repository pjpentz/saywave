/**
 * Interface for transcription providers
 * Designed to wrap existing functionality with zero changes
 */
export interface ITranscriptionProvider {
  readonly type: 'local' | 'openai'
  readonly name: string

  /**
   * Transcribe audio file to text
   */
  transcribe(
    audioFilePath: string,
    modelId?: string,
    options?: TranscriptionOptions
  ): Promise<string>

  /**
   * Get available models for this provider
   */
  getAvailableModels(): Promise<TranscriptionModel[]>

  /**
   * Whether this provider's transcriptions should be post-processed
   */
  requiresCleaning(): boolean

  /**
   * Whether this provider's transcriptions should be AI-improved
   */
  requiresAiImprovement(): boolean
}

export type TranscriptionProviderFailureCode =
  | 'AUTH'
  | 'BILLING'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'UNAVAILABLE'

/** A finite provider failure that is safe to route across recovery UI. */
export class TranscriptionProviderFailure extends Error {
  public constructor(public readonly code: TranscriptionProviderFailureCode) {
    super(code)
    this.name = 'TranscriptionProviderFailure'
  }
}

/** Optional cancellation boundary for providers that own a child process or network request. */
export interface TranscriptionOptions {
  signal?: AbortSignal
}

export interface TranscriptionModel {
  id: string
  name: string
  provider: 'local' | 'openai'
  description: string
  available: boolean
  /** Capability metadata only; `unknown` means model discovery did not probe credentials. */
  credentialStatus?: 'configured' | 'not-configured' | 'unknown'
  // Enhanced metadata for model selection
  fileSize?: string
  ramRequired?: string
  accuracy?: string
  speed?: string
  hardwareRequirements?: {
    minRamMB: number
    recommended: boolean
  }
}

export interface ModelSpec {
  name: string
  description: string
  fileSize: string
  ramRequired: string
  accuracy: string
  speed: string
  minRamMB: number
}
