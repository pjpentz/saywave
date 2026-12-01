import * as fs from 'fs'

import {
  API_KEY_NAMES,
  OPENAI_TRANSCRIPTION_MODEL,
  type ApiKeyName
} from '../../../../common/constants'
import { isHistoryText } from '../../../../common/rendererPayloadValidation'
import { createOpenAiClient } from '../../../services/createOpenAiClient'
import { classifyOpenAiValidationError } from '../../settings/providers/OpenAiProvider'
import {
  TranscriptionProviderFailure,
  type ITranscriptionProvider,
  type TranscriptionModel,
  type TranscriptionOptions,
  type TranscriptionProviderFailureCode
} from './ITranscriptionProvider'

export interface OpenAiApiKeyReader {
  getApiKey(key: ApiKeyName): Promise<string | null>
}

export interface OpenAiTranscriptionProviderOptions {
  request?: (
    apiKey: string,
    audioFilePath: string,
    modelId: string,
    signal?: AbortSignal
  ) => Promise<string>
}

/** Raised when the dictation was cancelled before its audio was sent. */
export class OpenAiTranscriptionCancelled extends Error {
  constructor() {
    super('OpenAI transcription was cancelled.')
  }
}

const mapOpenAiFailure = (error: unknown): TranscriptionProviderFailureCode => {
  switch (classifyOpenAiValidationError(error)) {
    case 'INVALID_KEY':
      return 'AUTH'
    case 'BILLING_ERROR':
      return 'BILLING'
    case 'NO_NETWORK':
      return 'NETWORK'
    case 'TIMEOUT':
      return 'TIMEOUT'
    default:
      return 'UNAVAILABLE'
  }
}

export class OpenAiTranscriptionProvider implements ITranscriptionProvider {
  readonly type = 'openai' as const
  readonly name = 'OpenAI Speech-to-Text'

  constructor(
    private readonly apiKeyReader: OpenAiApiKeyReader,
    private readonly options: OpenAiTranscriptionProviderOptions = {}
  ) {}

  async transcribe(
    audioFilePath: string,
    modelId: string = OPENAI_TRANSCRIPTION_MODEL,
    options: TranscriptionOptions = {}
  ): Promise<string> {
    const { signal } = options
    const apiKey = await this.getApiKey()
    // Check file size limit (25MB)
    const stats = await fs.promises.stat(audioFilePath)
    if (stats.size > 25 * 1024 * 1024) {
      throw new Error('File size exceeds OpenAI 25MB limit')
    }
    // A cancel during the Keychain read or file check must stop the upload, not just hide its result.
    if (signal?.aborted) throw new OpenAiTranscriptionCancelled()

    try {
      const text = this.options.request
        ? await this.options.request(apiKey, audioFilePath, modelId, signal)
        : await this.requestTranscription(apiKey, audioFilePath, modelId, signal)

      const transcript = typeof text === 'string' ? text.trim() : null
      if (!isHistoryText(transcript)) throw new Error('OpenAI transcription result is invalid')
      console.log(`[OpenAiTranscriptionProvider] Transcription successful`)
      return transcript
    } catch (error: unknown) {
      if (signal?.aborted) throw new OpenAiTranscriptionCancelled()
      // Do not propagate raw SDK errors: they may contain credentials, URLs, or response payloads.
      throw new TranscriptionProviderFailure(mapOpenAiFailure(error))
    }
  }

  async getAvailableModels(): Promise<TranscriptionModel[]> {
    // Model discovery is a capability roster. It must not read Keychain simply because the
    // Settings page opened; the actual cloud transcription operation checks the key.
    return [
      {
        id: OPENAI_TRANSCRIPTION_MODEL,
        name: 'GPT Transcribe (Cloud)',
        provider: 'openai',
        description: 'Recommended high-accuracy transcription for recorded audio',
        available: true,
        credentialStatus: 'unknown'
      }
    ]
  }

  requiresCleaning(): boolean {
    return false // OpenAI transcripts skip the local transcript cleaner
  }

  requiresAiImprovement(): boolean {
    return true // Users should be able to choose to apply AI filtering over transcription
  }

  private async getApiKey(): Promise<string> {
    const apiKey = await this.apiKeyReader.getApiKey(API_KEY_NAMES.openai)
    if (!apiKey) {
      throw new TranscriptionProviderFailure('AUTH')
    }
    return apiKey
  }

  private async requestTranscription(
    apiKey: string,
    audioFilePath: string,
    modelId: string,
    signal?: AbortSignal
  ): Promise<string> {
    const client = createOpenAiClient(apiKey)
    const transcription = await client.audio.transcriptions.create(
      { file: fs.createReadStream(audioFilePath), model: modelId },
      { signal }
    )
    return transcription.text
  }
}
