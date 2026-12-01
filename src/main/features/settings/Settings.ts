import { DEFAULT_OPENAI_REFINEMENT_MODEL } from '@common/constants'
import { SettingsKeys, type ProviderKeyStatus } from '@common/ipcEvents'
import type { OverlayLayout } from '@common/overlayGeometry'
import type { AiProviderType } from '@common/types/aiProviders'
import {
  DEFAULT_ONBOARDING_SEMANTIC_STATE,
  type OnboardingSemanticState
} from '@common/types/onboarding'
import type { Prompt } from '@common/types/prompts'
import { DEFAULT_SHORTCUT_VALUES } from '@common/types/shortcuts'
import {
  DEFAULT_VISUALIZER_PALETTE_ID,
  DEFAULT_VISUALIZER_STYLE_ID,
  type VisualizerPaletteId,
  type VisualizerStyleId
} from '@common/types/visualizer'

import { DEFAULT_PROMPTS } from './DefaultPrompts'

export interface Settings {
  [SettingsKeys.HOTKEY]: string
  [SettingsKeys.ACTIVE_AI_PROVIDER]: AiProviderType
  [SettingsKeys.MARKDOWN_LIVE_PREVIEW]: boolean
  [SettingsKeys.HOTKEY_START]: string
  [SettingsKeys.HOTKEY_STOP_INSERT]: string
  [SettingsKeys.HOTKEY_STOP_EDIT]: string
  [SettingsKeys.HOTKEY_CANCEL]: string
  [SettingsKeys.MODEL_NAME]: string
  [SettingsKeys.AI_EDITING]: boolean
  [SettingsKeys.PLAY_SOUNDS]: boolean
  [SettingsKeys.PROMPTS]: Prompt[]
  [SettingsKeys.OPENAI_MODEL_NAME]: string // OpenAI model selection for text improvement
  [SettingsKeys.USER_SELECTED_PROMPT_ID]: string | null // User's last manual prompt selection
  [SettingsKeys.USER_SELECTED_MODEL]: string // User's last manual model selection
  [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: string | null // Currently active prompt for transcription
  [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: string // Separate from the text refinement model
  [SettingsKeys.VISUALIZER_STYLE]: VisualizerStyleId
  [SettingsKeys.VISUALIZER_PALETTE]: VisualizerPaletteId
  [SettingsKeys.OVERLAY_RECORDING_LAYOUT]: OverlayLayout
  [SettingsKeys.THEME]: 'light' | 'dark' | 'system'
  [SettingsKeys.API_KEY_STATUS]: Record<AiProviderType, ProviderKeyStatus>
  [SettingsKeys.ONBOARDING_SEMANTIC_STATE]: OnboardingSemanticState
  /** Non-secret display hint ("sk-…" + last four) for the stored OpenAI key. Empty when none. */
  [SettingsKeys.OPENAI_KEY_HINT]: string
}

export const DEFAULT_SETTINGS = {
  [SettingsKeys.ACTIVE_AI_PROVIDER]: 'openai',
  [SettingsKeys.MARKDOWN_LIVE_PREVIEW]: true,
  [SettingsKeys.MODEL_NAME]: 'base',
  [SettingsKeys.HOTKEY]: 'Cmd+Shift+Space',
  [SettingsKeys.AI_EDITING]: true,
  [SettingsKeys.PLAY_SOUNDS]: true,
  [SettingsKeys.HOTKEY_START]: DEFAULT_SHORTCUT_VALUES.start,
  [SettingsKeys.HOTKEY_STOP_INSERT]: DEFAULT_SHORTCUT_VALUES.stopInsert,
  [SettingsKeys.HOTKEY_STOP_EDIT]: DEFAULT_SHORTCUT_VALUES.stopReview,
  [SettingsKeys.HOTKEY_CANCEL]: DEFAULT_SHORTCUT_VALUES.cancel,
  [SettingsKeys.PROMPTS]: DEFAULT_PROMPTS.map((p) => ({ ...p })), // Use mutable array for settings
  [SettingsKeys.OPENAI_MODEL_NAME]: DEFAULT_OPENAI_REFINEMENT_MODEL,
  [SettingsKeys.USER_SELECTED_PROMPT_ID]: null, // No manual selection initially
  [SettingsKeys.USER_SELECTED_MODEL]: DEFAULT_OPENAI_REFINEMENT_MODEL,
  [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: null, // No active transcription prompt initially
  [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: 'base.en', // Default to local transcription
  [SettingsKeys.VISUALIZER_STYLE]: DEFAULT_VISUALIZER_STYLE_ID,
  [SettingsKeys.VISUALIZER_PALETTE]: DEFAULT_VISUALIZER_PALETTE_ID,
  [SettingsKeys.OVERLAY_RECORDING_LAYOUT]: 'expanded',
  [SettingsKeys.THEME]: 'system',
  [SettingsKeys.API_KEY_STATUS]: { openai: 'not-configured' },
  [SettingsKeys.ONBOARDING_SEMANTIC_STATE]: DEFAULT_ONBOARDING_SEMANTIC_STATE,
  [SettingsKeys.OPENAI_KEY_HINT]: ''
} as const satisfies Settings
