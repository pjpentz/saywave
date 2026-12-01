import OpenAI from 'openai'

export const OPENAI_API_BASE_URL = 'https://api.openai.com/v1'

/**
 * Creates an OpenAI client that ignores the SDK's environment overrides. Without these explicit
 * options, a stray `OPENAI_BASE_URL` would send the Keychain-held key, audio, and transcripts to
 * another host, `OPENAI_LOG` would print request bodies past SafeLogger, and `OPENAI_ORG_ID` or
 * `OPENAI_PROJECT_ID` would bill a different account than the one the person configured.
 */
export const createOpenAiClient = (apiKey: string, options: { maxRetries?: number } = {}): OpenAI =>
  new OpenAI({
    apiKey,
    baseURL: OPENAI_API_BASE_URL,
    organization: null,
    project: null,
    logLevel: 'off',
    ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries })
  })
