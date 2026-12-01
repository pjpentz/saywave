/**
 * Common types for IPC communication between main and renderer processes
 */

import type { HistoryItem } from './types/history'
import type { ActiveAppInfo } from '../main/services/AppDetectorService'
import type { OverlayLayout, OverlayPoint, OverlayRect } from './overlayGeometry'
export {
  isOverlayMenuStatePayload,
  isOverlayOpenAppViewPayload,
  isOverlaySessionActionPayload
} from './types/overlayMenu'
export type {
  OverlayAppView,
  OverlayMenuClosePayload,
  OverlayMenuStatePayload,
  OverlayOpenAppViewPayload,
  OverlaySessionActionPayload
} from './types/overlayMenu'

/**
 * Response status types
 */
export type IpcResponseStatus = 'success' | 'error' | 'warning'

/**
 * Error codes for transcription-related responses
 */
export enum TranscriptionErrorCode {
  TRANSCRIPTION_FAILED = 'TRANSCRIPTION_FAILED',
  MODEL_NOT_FOUND = 'MODEL_NOT_FOUND',
  CONVERSION_FAILED = 'CONVERSION_FAILED',
  AUDIO_TOO_SHORT = 'AUDIO_TOO_SHORT',
  AUDIO_TOO_QUIET = 'AUDIO_TOO_QUIET',
  NO_SPEECH_DETECTED = 'NO_SPEECH_DETECTED',
  UNKNOWN_ERROR = 'UNKNOWN_ERROR',
  INSERT_FAILED = 'INSERT_FAILED',
  PROVIDER_AUTH = 'PROVIDER_AUTH',
  PROVIDER_BILLING = 'PROVIDER_BILLING',
  PROVIDER_NETWORK = 'PROVIDER_NETWORK',
  PROVIDER_TIMEOUT = 'PROVIDER_TIMEOUT'
}

/**
 * Base interface for IPC responses
 */
export interface IpcResponse<T = null> {
  status: IpcResponseStatus
  code?: string
  message?: string
  data?: T
  errorDetails?: string
}

/**
 * IPC channel names
 */
export const IpcChannels = {
  MINIMIZE_WINDOW: 'minimize-window',
  MAXIMIZE_WINDOW: 'maximize-window',
  START_RECORDING: 'start-recording',
  STOP_RECORDING: 'stop-recording',
  OVERLAY_RECORDING_LIVE: 'overlay-recording-live',
  OVERLAY_VOICE_FEATURES: 'overlay-voice-features',
  OVERLAY_EXIT_REQUEST: 'overlay-exit-request',
  OVERLAY_EXIT_COMPLETE: 'overlay-exit-complete',
  OVERLAY_FINALIZING: 'overlay-finalizing',
  OVERLAY_V2_MESSAGE_BOUNDS: 'overlay-v2-message-bounds',
  OVERLAY_V2_MESSAGE_ACTION: 'overlay-v2-message-action',
  INSERT_NUDGE_STATE: 'insert-nudge-state',
  INSERT_NUDGE_GET_STATE: 'insert-nudge-get-state',
  INSERT_NUDGE_ACTION: 'insert-nudge-action',
  TRANSCRIPTION_ERROR: 'transcription-error',
  TRANSCRIPTION_WARNING: 'transcription-warning',
  CANCEL_TRANSCRIPTION: 'cancel-transcription',
  GET_SETTING: 'get-setting',
  SET_SETTING: 'set-setting',
  GET_ALL_HISTORY: 'get-all-history',
  SAVE_HISTORY_ITEM: 'save-history-item',
  UPDATE_HISTORY_ITEM: 'update-history-item',
  AUTOSAVE_HISTORY_ITEM: 'autosave-history-item',
  HISTORY_UPDATED: 'HISTORY_UPDATED',
  GET_HISTORY_ITEM: 'get-history-item',
  CLEAR_HISTORY: 'clear-history',
  DELETE_HISTORY_ITEM: 'delete-history-item',
  TRANSCRIPTION_SUCCESS: 'transcription-success',
  // Overlay editor: show transcript in overlay window
  DISPLAY_TRANSCRIPT_IN_EDITOR: 'display-transcript-in-editor',
  OVERLAY_V2_READY: 'overlay-v2-ready',
  OVERLAY_V2_SET_INTERACTIVE: 'overlay-v2-set-interactive',
  OVERLAY_V2_INTERACTIVE_CHANGED: 'overlay-v2-interactive-changed',
  OVERLAY_V2_SET_LAYOUT: 'overlay-v2-set-layout',
  OVERLAY_V2_BEGIN_DRAG: 'overlay-v2-begin-drag',
  OVERLAY_V2_END_DRAG: 'overlay-v2-end-drag',
  OVERLAY_V2_MENU_STATE: 'overlay-v2-menu-state',
  OVERLAY_V2_CLOSE_MENU: 'overlay-v2-close-menu',
  OVERLAY_V2_SESSION_ACTION: 'overlay-v2-session-action',
  OVERLAY_V2_OPEN_APP_VIEW: 'overlay-v2-open-app-view',
  GET_OVERLAY_DISPLAY_METRICS: 'get-overlay-display-metrics',
  // Prompts management
  GET_PROMPTS: 'get-prompts',
  SAVE_PROMPT: 'save-prompt',
  TOGGLE_PROMPT_AUTO: 'toggle-prompt-auto',
  DELETE_PROMPT: 'delete-prompt',
  RESET_PROMPTS_TO_DEFAULTS: 'reset-prompts-to-defaults',
  // Added new channels
  SET_THEME_PREFERENCE: 'set-theme-preference',
  // User manual selection channels
  SET_USER_PROMPT_SELECTION: 'set-user-prompt-selection',
  SET_ACTIVE_TRANSCRIPTION_PROMPT: 'set-active-transcription-prompt',
  GET_SETTINGS_SHORTCUTS: 'get-settings-shortcuts',
  UPDATE_SETTINGS_SHORTCUT: 'update-settings-shortcut',
  RESET_SETTINGS_SHORTCUTS: 'reset-settings-shortcuts',
  SUSPEND_SHORTCUTS_FOR_CAPTURE: 'suspend-shortcuts-for-capture',
  RESUME_SHORTCUTS_AFTER_CAPTURE: 'resume-shortcuts-after-capture',
  SETTINGS_SHORTCUTS_CHANGED: 'settings-shortcuts-changed',
  GET_SETTINGS_MODELS: 'get-settings-models',
  START_SETTINGS_MODEL_INSTALL: 'start-settings-model-install',
  RETRY_SETTINGS_MODEL_INSTALL: 'retry-settings-model-install',
  UNINSTALL_SETTINGS_MODEL: 'uninstall-settings-model',
  SELECT_SETTINGS_TRANSCRIPTION_MODEL: 'select-settings-transcription-model',
  REVEAL_SETTINGS_MODEL: 'reveal-settings-model',
  SETTINGS_MODELS_CHANGED: 'settings-models-changed',
  GET_SETTINGS_OPENAI_CREDENTIAL: 'get-settings-openai-credential',
  VALIDATE_SAVE_SETTINGS_OPENAI_KEY: 'validate-save-settings-openai-key',
  DELETE_SETTINGS_OPENAI_KEY: 'delete-settings-openai-key',
  SETTINGS_OPENAI_CREDENTIAL_CHANGED: 'settings-openai-credential-changed',
  // Phase 4: Transcription model management
  GET_AVAILABLE_TRANSCRIPTION_MODELS: 'get-available-transcription-models',
  HAS_AVAILABLE_SELECTED_TRANSCRIPTION_MODEL: 'has-available-selected-transcription-model',
  // Phase 2: Model file management
  CANCEL_MODEL_DOWNLOAD: 'cancel-model-download',
  GET_READINESS: 'get-readiness',
  GET_DEFAULT_MICROPHONE_NAME: 'get-default-microphone-name',
  RUN_SETUP_FIXTURE_TEST: 'run-setup-fixture-test',
  GET_ONBOARDING_SNAPSHOT: 'get-onboarding-snapshot',
  ONBOARDING_SNAPSHOT_CHANGED: 'onboarding-snapshot-changed',
  CHOOSE_ONBOARDING_PROVIDER: 'choose-onboarding-provider',
  VALIDATE_SAVE_ONBOARDING_OPENAI_KEY: 'validate-save-onboarding-openai-key',
  START_ONBOARDING_MODEL_INSTALL: 'start-onboarding-model-install',
  ONBOARDING_MODEL_JOB_CHANGED: 'onboarding-model-job-changed',
  OPEN_ONBOARDING_PERMISSION_SETTINGS: 'open-onboarding-permission-settings',
  OPEN_PERMISSION_RECOVERY_SETTINGS: 'open-permission-recovery-settings',
  RELAUNCH_FOR_ACCESSIBILITY: 'relaunch-for-accessibility',
  RELAUNCH_SETTINGS_FOR_ACCESSIBILITY: 'relaunch-settings-for-accessibility',
  REBIND_ONBOARDING_START_HOTKEY: 'rebind-onboarding-start-hotkey',
  ARM_ONBOARDING_TRY: 'arm-onboarding-try',
  DISARM_ONBOARDING_TRY: 'disarm-onboarding-try',
  RETRY_ONBOARDING_TRY: 'retry-onboarding-try',
  ONBOARDING_TRY_EVENT: 'onboarding-try-event',
  OPEN_ONBOARDING_SETTINGS: 'open-onboarding-settings',
  COPY_ONBOARDING_TEXT: 'copy-onboarding-text',
  COMPLETE_ONBOARDING: 'complete-onboarding',
  GET_REVIEW_INSERT_OFFER: 'get-review-insert-offer',
  DISMISS_REVIEW_INSERT_OFFER: 'dismiss-review-insert-offer',
  SET_ONBOARDING_WINDOW_HEIGHT: 'set-onboarding-window-height',
  OPEN_EXTERNAL_LINK: 'open-external-link',
  GET_ALL_INSTALLED_APPS: 'get-all-installed-apps'
  // Remove: REQUEST_LINK_URL, SUBMIT_LINK_URL, RECEIVE_LINK_URL
} as const

/**
 * Type for transcription error response
 */
export interface TranscriptionErrorResponse extends IpcResponse<null> {
  status: 'error'
  code: TranscriptionErrorCode
  message: string
  errorDetails?: string
}

/**
 * Type for transcription warning response
 */
export interface TranscriptionWarningResponse extends IpcResponse<null> {
  status: 'warning'
  code: TranscriptionErrorCode
  message: string
}

// Settings Keys
export const SettingsKeys = {
  ACTIVE_AI_PROVIDER: 'activeAiProvider',
  MARKDOWN_LIVE_PREVIEW: 'markdownLivePreview',
  MODEL_NAME: 'modelName',
  HOTKEY: 'hotkey',
  AI_EDITING: 'aiEditing',
  HOTKEY_START: 'hotkeyStart', // Default: Option+Space (idle Start only)
  HOTKEY_STOP_INSERT: 'hotkeyStopInsert', // Default/migration: persisted Start binding
  HOTKEY_STOP_EDIT: 'hotkeyStopEdit', // Default: Control+Space
  HOTKEY_CANCEL: 'hotkeyCancel', // Default: Escape
  PROMPTS: 'prompts', // Stores array of Prompt objects
  OPENAI_MODEL_NAME: 'openaiModelName', // OpenAI model selection for text improvement
  THEME: 'theme-preference', // Add theme settings key
  VISUALIZER_STYLE: 'visualizerStyle',
  VISUALIZER_PALETTE: 'visualizerPalette',
  OVERLAY_RECORDING_LAYOUT: 'overlayRecordingLayout',
  USER_SELECTED_PROMPT_ID: 'userSelectedPromptId', // User's last manual prompt selection
  USER_SELECTED_MODEL: 'userSelectedModel', // User's last manual model selection
  ACTIVE_TRANSCRIPTION_PROMPT_ID: 'activeTranscriptionPromptId', // Currently active prompt for transcription
  ACTIVE_TRANSCRIPTION_MODEL: 'activeTranscriptionModel', // NEW: Separate from AI improvement model
  API_KEY_STATUS: 'apiKeyStatus',
  OPENAI_KEY_HINT: 'openaiKeyHint', // Non-secret display hint (prefix + last four) for the stored key
  PLAY_SOUNDS: 'playSounds', // Recording start, stop, and cancel cues in the overlay

  ONBOARDING_SEMANTIC_STATE: 'onboardingSemanticState'
  // Remove HOTKEY_STOP_INSERT as it's now handled by HOTKEY_START
} as const

export type SettingsKey = (typeof SettingsKeys)[keyof typeof SettingsKeys]

export type ProviderKeyStatus = 'configured' | 'not-configured' | 'unknown'

/**
 * Response type for history operations
 */
export interface HistoryResponse extends IpcResponse<HistoryItem | HistoryItem[] | null> {
  status: IpcResponseStatus
  data?: HistoryItem | HistoryItem[] | null
  code?:
    | 'HISTORY_NOT_FOUND'
    | 'HISTORY_SAVE_FAILED'
    | 'HISTORY_DELETE_FAILED'
    | 'HISTORY_CLEAR_FAILED'
  message?: string
  errorDetails?: string
}

/**
 * Response type for getting all history items
 */
export interface GetAllHistoryResponse extends IpcResponse<HistoryItem[]> {
  status: IpcResponseStatus
  data?: HistoryItem[]
  code?: 'HISTORY_NOT_FOUND' | 'HISTORY_FETCH_FAILED'
  message?: string
  errorDetails?: string
}

/**
 * Response type for saving a history item
 */
export interface SaveHistoryResponse extends IpcResponse<HistoryItem> {
  status: IpcResponseStatus
  data?: HistoryItem
  code?: 'HISTORY_SAVE_FAILED'
  message?: string
  errorDetails?: string
}

/**
 * Response type for updating a history item
 */
export interface UpdateHistoryResponse extends IpcResponse<HistoryItem> {
  status: IpcResponseStatus
  data?: HistoryItem
  code?: 'HISTORY_UPDATE_FAILED' | 'HISTORY_NOT_FOUND'
  message?: string
  errorDetails?: string
}

/**
 * Response type for getting a single history item
 */
export interface GetHistoryItemResponse extends IpcResponse<HistoryItem> {
  status: IpcResponseStatus
  data?: HistoryItem
  code?: 'HISTORY_NOT_FOUND' | 'HISTORY_FETCH_FAILED'
  message?: string
  errorDetails?: string
}

/**
 * Response type for clearing history
 */
export interface ClearHistoryResponse extends IpcResponse<void> {
  status: IpcResponseStatus
  code?: 'HISTORY_CLEAR_FAILED'
  message?: string
  errorDetails?: string
}

/**
 * Payload for displaying a transcript in the editor overlay window
 */
export interface DisplayTranscriptPayload {
  transcript: string
  historyItemId?: string // Optional history item ID for tracking edits
  /** Set when transcription ended early, so Review can say the text is cut short. */
  incomplete?: boolean
}

// Define the payload type for the start recording event
export type StartRecordingPayload = ActiveAppInfo | null

/** Main-to-renderer timing context. It carries no start context beyond one monotonic stamp. */
export interface StartTimingSessionContext {
  nativeShowAtMs: number
}

/** The four start stages main once received from the renderer; main now measures them itself. */
export interface StartTimingRendererDurations {
  nativeShowToRendererStartReceiptMs: number
  rendererStartReceiptToModelReadyMs: number
  modelReadyToGetUserMediaCompletionMs: number
  getUserMediaCompletionToRecordingAcknowledgementMs: number
}

/** The complete privacy-safe line emitted after a hotkey start becomes live. */
export interface StartTimingDurations extends StartTimingRendererDurations {
  hotkeyCallbackToInterceptorResolvedMs: number
  interceptorResolvedToSessionCreatedMs: number
  sessionCreatedToForegroundAppLookupStartMs: number
  hotkeyCallbackToForegroundAppLookupStartMs: number
  foregroundAppLookupMs: number
  foregroundAppLookupResolutionToPageReadyMs: number
  pageReadyToNativeShowMs: number
}

export interface OverlayDisplayMetrics {
  displayId: number
  windowBounds: OverlayRect
  pillBounds: OverlayRect
  workArea: OverlayRect
}

export interface OverlayInteractivePayload {
  interactive: boolean
}

export interface OverlayInteractiveStatePayload extends OverlayInteractivePayload {
  pointer: OverlayPoint | null
}

export const isOverlayInteractivePayload = (value: unknown): value is OverlayInteractivePayload =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Partial<OverlayInteractivePayload>).interactive === 'boolean'

export const isOverlayLayout = (value: unknown): value is OverlayLayout =>
  value === 'expanded' || value === 'collapsed'

/**
 * Types for model management operations
 */
export interface ModelManagementResponse<T = null> extends IpcResponse<T> {
  status: IpcResponseStatus
  data?: T
  code?:
    | 'MODEL_NOT_FOUND'
    | 'MODEL_ALREADY_EXISTS'
    | 'DOWNLOAD_FAILED'
    | 'INSTALL_FAILED'
    | 'UNINSTALL_FAILED'
    | 'INSUFFICIENT_SPACE'
    | 'SYSTEM_INCOMPATIBLE'
    | 'DOWNLOAD_CANCELLED'
  message?: string
  errorDetails?: string
}
