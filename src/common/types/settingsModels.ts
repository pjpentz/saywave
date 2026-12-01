import { OPENAI_TRANSCRIPTION_MODEL } from '../constants'
import type { ProviderKeyStatus } from '../ipcEvents'
import {
  ONBOARDING_WHISPER_MODEL_IDS,
  type ModelInstallErrorCode,
  type ModelInstallJobSnapshot,
  type OnboardingWhisperModelId
} from './onboarding'

export const SETTINGS_WHISPER_MODEL_IDS = ONBOARDING_WHISPER_MODEL_IDS

export type SettingsWhisperModelId = (typeof SETTINGS_WHISPER_MODEL_IDS)[number]

export interface LocalModelPresentation {
  modelId: OnboardingWhisperModelId
  name: 'Base' | 'Small' | 'Medium'
  approximateDownload: '150 MB' | '500 MB' | '1.5 GB'
  speed: 1 | 2 | 3
  accuracy: 1 | 2 | 3
  speedLabel: string
  accuracyLabel: string
}

export const LOCAL_MODEL_PRESENTATIONS: readonly LocalModelPresentation[] = [
  {
    modelId: 'base.en',
    name: 'Base',
    approximateDownload: '150 MB',
    speed: 3,
    accuracy: 1,
    speedLabel: 'Speed: 3 out of 3',
    accuracyLabel: 'Accuracy: 1 out of 3'
  },
  {
    modelId: 'small.en',
    name: 'Small',
    approximateDownload: '500 MB',
    speed: 2,
    accuracy: 2,
    speedLabel: 'Speed: 2 out of 3',
    accuracyLabel: 'Accuracy: 2 out of 3'
  },
  {
    modelId: 'medium.en',
    name: 'Medium',
    approximateDownload: '1.5 GB',
    speed: 1,
    accuracy: 3,
    speedLabel: 'Speed: 1 out of 3',
    accuracyLabel: 'Accuracy: 3 out of 3'
  }
] as const

export type SettingsModelUninstallState = 'idle' | 'uninstalling' | 'failed'

export interface SettingsModelRowSnapshot {
  modelId: SettingsWhisperModelId
  installed: boolean
  valid: boolean
  active: boolean
  job: ModelInstallJobSnapshot | null
  uninstallState: SettingsModelUninstallState
}

export interface SettingsModelSnapshot {
  rows: readonly SettingsModelRowSnapshot[]
  selectedModelId: string
  activeLocalModelId: SettingsWhisperModelId | null
  cloud: {
    modelId: typeof OPENAI_TRANSCRIPTION_MODEL
    keyStatus: ProviderKeyStatus
    available: boolean
  }
}

export type SettingsModelOperationErrorCode =
  | ModelInstallErrorCode
  | 'ALREADY_ACTIVE'
  | 'ALREADY_INSTALLED'
  | 'INVALID_MODEL'
  | 'MODEL_UNAVAILABLE'
  | 'UNINSTALL_FAILED'
  | 'PERSISTENCE_FAILED'

export type SettingsModelOperationResult =
  | { status: 'success'; snapshot: SettingsModelSnapshot }
  | {
      status: 'error'
      code: SettingsModelOperationErrorCode
      message: string
      snapshot: SettingsModelSnapshot
    }

/** Result of asking the main process to reveal an installed model file in the OS file browser. */
export type SettingsModelRevealResult =
  | { status: 'success' }
  | { status: 'error'; code: 'INVALID_MODEL' | 'NOT_INSTALLED'; message: string }

export const isSettingsWhisperModelId = (value: unknown): value is SettingsWhisperModelId =>
  typeof value === 'string' && (SETTINGS_WHISPER_MODEL_IDS as readonly string[]).includes(value)

export const isSettingsTranscriptionModelId = (value: unknown): value is string =>
  value === OPENAI_TRANSCRIPTION_MODEL || isSettingsWhisperModelId(value)
