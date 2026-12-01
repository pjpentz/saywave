import type { OpenAiValidationErrorCode } from './onboarding'

export type SettingsOpenAiCredentialStatus = 'configured' | 'not-configured' | 'unknown'

export interface SettingsOpenAiCredentialSnapshot {
  status: SettingsOpenAiCredentialStatus
  /**
   * Non-secret display hint for the stored key ("sk-…" + last four), captured when the key is
   * validated and saved — never read back from the keychain. Null for every status but
   * `configured` and for keys saved before the hint existed.
   */
  hint: string | null
}

export type SettingsOpenAiCredentialErrorCode = OpenAiValidationErrorCode | 'KEYCHAIN_DELETE_FAILED'

export type SettingsOpenAiCredentialResult =
  | { status: 'success'; snapshot: SettingsOpenAiCredentialSnapshot }
  | {
      status: 'error'
      code: SettingsOpenAiCredentialErrorCode
      message: string
      retryable: boolean
      selectField: boolean
      snapshot: SettingsOpenAiCredentialSnapshot
    }
