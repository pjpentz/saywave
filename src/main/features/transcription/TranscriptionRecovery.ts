import { TranscriptionErrorCode, type TranscriptionErrorResponse } from '../../../common/ipcEvents'
import { PRODUCT_NAME } from '../../../common/product'
import { TranscriptionProviderFailure } from './providers/ITranscriptionProvider'

/** Maps raw provider/native failures to finite, non-secret recovery guidance. */
export const toTranscriptionRecoveryResponse = (error: unknown): TranscriptionErrorResponse => {
  if (error instanceof TranscriptionProviderFailure) {
    switch (error.code) {
      case 'AUTH':
        return {
          status: 'error',
          code: TranscriptionErrorCode.PROVIDER_AUTH,
          message:
            'OpenAI transcription needs a valid API key. Update it in Settings or select local Whisper.',
          errorDetails: undefined
        }
      case 'BILLING':
        return {
          status: 'error',
          code: TranscriptionErrorCode.PROVIDER_BILLING,
          message:
            'The speech provider could not process this request because of its account status.',
          errorDetails: undefined
        }
      case 'NETWORK':
        return {
          status: 'error',
          code: TranscriptionErrorCode.PROVIDER_NETWORK,
          message: 'The speech provider could not be reached. Check your connection and try again.',
          errorDetails: undefined
        }
      case 'TIMEOUT':
        return {
          status: 'error',
          code: TranscriptionErrorCode.PROVIDER_TIMEOUT,
          message: 'The speech provider took too long to respond. Try again.',
          errorDetails: undefined
        }
      default:
        break
    }
  }
  const detail = error instanceof Error ? error.message : ''
  if (/selected local model|model is not available|model.*not found/i.test(detail)) {
    return {
      status: 'error',
      code: TranscriptionErrorCode.MODEL_NOT_FOUND,
      // Removing the last local model leaves no selection that can transcribe, so name both ways
      // out. Cloud is never chosen automatically; the user picks it in Settings.
      message:
        'The selected transcription model is not ready. Install a local model, or choose GPT Transcribe (cloud), in Settings.',
      errorDetails: undefined
    }
  }
  if (/openai api key|api key.*not configured|key not found/i.test(detail)) {
    return {
      status: 'error',
      code: TranscriptionErrorCode.TRANSCRIPTION_FAILED,
      message:
        'OpenAI transcription needs a configured API key. Update it in Settings or select local Whisper.',
      errorDetails: undefined
    }
  }
  if (/accessibility|not permitted|paste/i.test(detail)) {
    return {
      status: 'error',
      code: TranscriptionErrorCode.INSERT_FAILED,
      message: `${PRODUCT_NAME} could not insert text. Enable Accessibility for Insert, or use Review instead.`,
      errorDetails: undefined
    }
  }
  return {
    status: 'error',
    code: TranscriptionErrorCode.TRANSCRIPTION_FAILED,
    message:
      'We couldn’t turn this dictation into text, check your transcription model and try again',
    errorDetails: undefined
  }
}
