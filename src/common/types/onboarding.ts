import { isStartShortcutBlocked, type ShortcutSnapshot } from './shortcuts'

export const ONBOARDING_WHISPER_MODEL_IDS = ['base.en', 'small.en', 'medium.en'] as const

export type OnboardingWhisperModelId = (typeof ONBOARDING_WHISPER_MODEL_IDS)[number]
export type OnboardingProviderChoice = 'unset' | 'openai' | 'local'

export interface OnboardingSemanticState {
  schemaVersion: 1
  providerChoice: OnboardingProviderChoice
  completed: boolean
  firstSuccessfulDictation: boolean
  menuBarHintShown: boolean
  reviewInsertOfferShown: boolean
}

export const DEFAULT_ONBOARDING_SEMANTIC_STATE: OnboardingSemanticState = {
  schemaVersion: 1,
  providerChoice: 'unset',
  completed: false,
  firstSuccessfulDictation: false,
  menuBarHintShown: false,
  reviewInsertOfferShown: false
}

export type OpenAiCredentialProbe = 'unchecked' | 'missing' | 'configured' | 'unavailable'

export type TranscriptionSetupState =
  | 'unselected'
  | 'openai-key-missing'
  | 'openai-key-ready'
  | 'openai-key-unavailable'
  | 'local-model-missing'
  | 'local-model-installing'
  | 'local-model-ready'
  | 'local-model-invalid'
  | 'local-model-failed'

export interface TranscriptionSetupProbe {
  choice: OnboardingProviderChoice
  state: TranscriptionSetupState
  selectedModelId: OnboardingWhisperModelId | null
  /** Cloud validation succeeded or the selected local installation was accepted. */
  mayAdvance: boolean
  /** The selected backend can transcribe immediately. */
  usableNow: boolean
}

export type MicrophonePermissionState =
  | 'not-determined'
  | 'granted'
  | 'denied'
  | 'restricted'
  | 'unknown'

export type AccessibilityPermissionState = 'not-granted' | 'relaunch-required' | 'ready' | 'unknown'

export interface OnboardingPermissionProbe {
  microphone: MicrophonePermissionState
  accessibility: AccessibilityPermissionState
}

export type OnboardingPermissionKind = 'microphone' | 'accessibility'

export type OpenPermissionSettingsResult =
  | { status: 'success' }
  | {
      status: 'error'
      code: 'UNSUPPORTED_PLATFORM' | 'OPEN_SETTINGS_FAILED'
      message: string
    }

export type {
  ShortcutAction as OnboardingHotkeyAction,
  ShortcutBindingSnapshot as HotkeyBindingProbe,
  ShortcutRegistrationState as HotkeyRegistrationState,
  ShortcutScope as HotkeyScope,
  ShortcutSnapshot as OnboardingHotkeyProbe
} from './shortcuts'

export type RebindStartHotkeyErrorCode =
  | 'BARE_KEY'
  | 'SHIFT_ONLY'
  | 'RESERVED_RECORDING_SHORTCUT'
  | 'INVALID_ACCELERATOR'
  | 'REGISTRATION_CONFLICT'
  | 'REGISTRATION_UNAVAILABLE'

export type RebindStartHotkeyResult =
  | { status: 'success'; hotkeys: ShortcutSnapshot }
  | {
      status: 'error'
      code: RebindStartHotkeyErrorCode
      message: string
      hotkeys: ShortcutSnapshot
    }

export type ModelInstallPhase =
  | 'not-installed'
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'installed'
  | 'failed'
  | 'interrupted'

export type ModelInstallErrorCode =
  | 'NO_NETWORK'
  | 'TIMEOUT'
  | 'INSUFFICIENT_SPACE'
  | 'SYSTEM_INCOMPATIBLE'
  | 'CHECKSUM_MISMATCH'
  | 'INSTALL_FAILED'
  | 'INTERRUPTED'

export interface ModelInstallJobSnapshot {
  modelId: OnboardingWhisperModelId
  phase: ModelInstallPhase
  downloadedBytes: number
  totalBytes: number
  percentage: number
  selected: boolean
  errorCode?: ModelInstallErrorCode
  retryable: boolean
}

export interface OnboardingModelProbe {
  jobs: readonly ModelInstallJobSnapshot[]
  installedCount: number
  activeModelId: OnboardingWhisperModelId | null
}

export type StartModelInstallResult =
  | { status: 'accepted'; job: ModelInstallJobSnapshot }
  | {
      status: 'error'
      code: ModelInstallErrorCode | 'ALREADY_ACTIVE' | 'ALREADY_INSTALLED'
      message: string
    }

export type OpenAiValidationErrorCode =
  | 'INVALID_KEY'
  | 'NO_NETWORK'
  | 'BILLING_ERROR'
  | 'TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'KEYCHAIN_SAVE_FAILED'

export type ValidateAndSaveOpenAiKeyResult =
  | { status: 'success' }
  | {
      status: 'error'
      code: OpenAiValidationErrorCode
      message: string
      selectField: boolean
      retryable: boolean
    }

export type OnboardingScreen =
  | 'intro'
  | 'speech-to-text'
  | 'connect-openai'
  | 'choose-model'
  | 'microphone'
  | 'text-insertion'
  | 'try'

export type OnboardingTryMode = 'insert' | 'review'
export type OnboardingBlockingIssue = 'start-hotkey-conflict' | null

export interface OnboardingResolverInput {
  semantic: OnboardingSemanticState
  transcription: TranscriptionSetupProbe
  permissions: OnboardingPermissionProbe
  hotkeys: ShortcutSnapshot
}

export type OnboardingEntryResolution =
  | { disposition: 'closed'; reason: 'completed' }
  | {
      disposition: 'open'
      screen: Exclude<OnboardingScreen, 'speech-to-text'>
      branch: 'openai' | 'local' | null
      defaultTryMode: 'insert' | null
      blockingIssue: OnboardingBlockingIssue
    }

export interface OnboardingLiveProbeSnapshot {
  semantic: OnboardingSemanticState
  credential: OpenAiCredentialProbe
  transcription: TranscriptionSetupProbe
  models: OnboardingModelProbe
  permissions: OnboardingPermissionProbe
  hotkeys: ShortcutSnapshot
  entry: OnboardingEntryResolution
}

export type OnboardingTryArmState = 'disarmed' | 'waiting-for-model' | 'armed'
export type OnboardingTryPipelinePhase = 'starting' | 'listening' | 'transcribing' | 'finalizing'
export type OnboardingTryErrorCode =
  | 'BACKEND_NOT_READY'
  | 'HOTKEY_UNAVAILABLE'
  | 'MICROPHONE_BLOCKED'
  | 'AUDIO_EMPTY'
  | 'AUDIO_TOO_SHORT'
  | 'AUDIO_CONVERSION_FAILED'
  | 'PROVIDER_AUTH'
  | 'PROVIDER_BILLING'
  | 'PROVIDER_NETWORK'
  | 'PROVIDER_TIMEOUT'
  | 'TRANSCRIPTION_FAILED'
  | 'MODEL_INSTALL_FAILED'

export type ArmOnboardingTryResult =
  | { status: 'armed'; mode: OnboardingTryMode }
  | {
      status: 'waiting-for-model'
      mode: OnboardingTryMode
      job: ModelInstallJobSnapshot
    }
  | {
      status: 'error'
      code: 'BACKEND_NOT_READY' | 'HOTKEY_UNAVAILABLE'
      message: string
    }

export type OnboardingTryEvent =
  | {
      type: 'arm-changed'
      state: OnboardingTryArmState
      mode: OnboardingTryMode
      job?: ModelInstallJobSnapshot
    }
  | {
      type: 'pipeline-phase'
      sessionId: string
      phase: OnboardingTryPipelinePhase
    }
  | { type: 'succeeded'; sessionId: string; mode: OnboardingTryMode; text: string }
  | {
      type: 'failed'
      sessionId: string | null
      code: OnboardingTryErrorCode
      message: string
      retryable: boolean
    }
  | { type: 'cancelled'; sessionId: string | null }

export type CompleteOnboardingResult =
  | { status: 'success'; showMenuBarHint: boolean }
  | { status: 'error'; code: 'PERSISTENCE_FAILED'; message: string }

export type OnboardingWindowHeight = 'intro' | 'interior'

export const isOnboardingWhisperModelId = (value: unknown): value is OnboardingWhisperModelId =>
  typeof value === 'string' &&
  ONBOARDING_WHISPER_MODEL_IDS.includes(value as OnboardingWhisperModelId)

export const isOnboardingProviderChoice = (value: unknown): value is OnboardingProviderChoice =>
  value === 'unset' || value === 'openai' || value === 'local'

export const isOnboardingSemanticState = (value: unknown): value is OnboardingSemanticState => {
  if (typeof value !== 'object' || value === null) return false
  const state = value as Partial<OnboardingSemanticState>
  const keys = Object.keys(value)
  const expectedKeys = [
    'schemaVersion',
    'providerChoice',
    'completed',
    'firstSuccessfulDictation',
    'menuBarHintShown',
    'reviewInsertOfferShown'
  ]
  return (
    keys.length === expectedKeys.length &&
    expectedKeys.every((key) => keys.includes(key)) &&
    state.schemaVersion === 1 &&
    isOnboardingProviderChoice(state.providerChoice) &&
    typeof state.completed === 'boolean' &&
    typeof state.firstSuccessfulDictation === 'boolean' &&
    typeof state.menuBarHintShown === 'boolean' &&
    typeof state.reviewInsertOfferShown === 'boolean'
  )
}

export const isOnboardingPermissionKind = (value: unknown): value is OnboardingPermissionKind =>
  value === 'microphone' || value === 'accessibility'

export const isOnboardingTryMode = (value: unknown): value is OnboardingTryMode =>
  value === 'insert' || value === 'review'

export const isOnboardingWindowHeight = (value: unknown): value is OnboardingWindowHeight =>
  value === 'intro' || value === 'interior'

export const resolveOnboardingEntry = ({
  semantic,
  transcription,
  permissions,
  hotkeys
}: OnboardingResolverInput): OnboardingEntryResolution => {
  if (semantic.completed) return { disposition: 'closed', reason: 'completed' }

  const blockingIssue: OnboardingBlockingIssue = isStartShortcutBlocked(hotkeys)
    ? 'start-hotkey-conflict'
    : null

  if (semantic.providerChoice === 'unset') {
    return {
      disposition: 'open',
      screen: 'intro',
      branch: null,
      defaultTryMode: null,
      blockingIssue
    }
  }
  if (semantic.providerChoice === 'openai' && !transcription.mayAdvance) {
    return {
      disposition: 'open',
      screen: 'connect-openai',
      branch: 'openai',
      defaultTryMode: null,
      blockingIssue
    }
  }
  if (semantic.providerChoice === 'local' && !transcription.mayAdvance) {
    return {
      disposition: 'open',
      screen: 'choose-model',
      branch: 'local',
      defaultTryMode: null,
      blockingIssue
    }
  }
  if (permissions.microphone !== 'granted') {
    return {
      disposition: 'open',
      screen: 'microphone',
      branch: semantic.providerChoice,
      defaultTryMode: null,
      blockingIssue
    }
  }
  if (permissions.accessibility === 'ready') {
    return {
      disposition: 'open',
      screen: 'try',
      branch: semantic.providerChoice,
      defaultTryMode: 'insert',
      blockingIssue
    }
  }
  return {
    disposition: 'open',
    screen: 'text-insertion',
    branch: semantic.providerChoice,
    defaultTryMode: null,
    blockingIssue
  }
}
