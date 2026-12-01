export type ReadinessIntent = 'review' | 'insert'

export type ReadinessAction =
  | 'none'
  | 'install-local-model'
  | 'add-openai-key'
  | 'replace-openai-key'
  | 'choose-refinement'
  | 'allow-microphone'
  | 'enable-accessibility'

export type TranscriptionReadinessState =
  | 'ready'
  | 'model-missing'
  | 'model-invalid'
  | 'credential-missing'
  | 'credential-unknown'

export interface TranscriptionReadiness {
  provider: 'local' | 'openai'
  modelId: string
  usable: boolean
  state: TranscriptionReadinessState
  message: string
}

export type RefinementReadinessState =
  | 'ready'
  | 'model-missing'
  | 'model-invalid'
  | 'credential-missing'
  | 'credential-unknown'

export interface RefinementReadiness {
  provider: 'none' | 'openai'
  modelId: string | null
  usable: boolean
  experimental: boolean
  state: RefinementReadinessState
  message: string
}

export type MicrophoneReadiness = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'
export type AccessibilityReadiness = 'ready' | 'not-ready' | 'not-checked' | 'not-applicable'

export interface ReadinessSnapshot {
  openAiKeyStatus: 'configured' | 'not-configured' | 'unknown'
  transcription: TranscriptionReadiness
  refinement: RefinementReadiness
  microphone: MicrophoneReadiness
  accessibility: AccessibilityReadiness
  intent: ReadinessIntent
  hotkeys: ShortcutValues
  recommendedAction: ReadinessAction
  recommendedMessage: string
}

export interface SetupFixtureTestResult {
  success: boolean
  message: string
  expectedText?: string
}

export const isReadinessIntent = (value: unknown): value is ReadinessIntent =>
  value === 'review' || value === 'insert'

import type { ShortcutValues } from './shortcuts'
