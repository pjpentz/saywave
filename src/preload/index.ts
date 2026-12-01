import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'
import {
  IpcChannels,
  SettingsKey,
  GetAllHistoryResponse,
  SaveHistoryResponse,
  UpdateHistoryResponse,
  GetHistoryItemResponse,
  ClearHistoryResponse,
  DisplayTranscriptPayload,
  IpcResponse,
  OverlayAppView,
  OverlayDisplayMetrics,
  OverlayInteractiveStatePayload,
  OverlayMenuClosePayload,
  OverlayMenuStatePayload,
  OverlaySessionActionPayload
} from '../common/ipcEvents'
import type { OverlayLayout } from '../common/overlayGeometry'
import type { DefaultMicrophoneNameResult } from '../common/types/microphone'
import type {
  ArmOnboardingTryResult,
  CompleteOnboardingResult,
  ModelInstallJobSnapshot,
  OnboardingLiveProbeSnapshot,
  OpenPermissionSettingsResult,
  OnboardingPermissionKind,
  OnboardingProviderChoice,
  OnboardingTryEvent,
  OnboardingTryMode,
  OnboardingWhisperModelId,
  OnboardingWindowHeight,
  RebindStartHotkeyResult,
  StartModelInstallResult,
  ValidateAndSaveOpenAiKeyResult
} from '../common/types/onboarding'
import type {
  ReadinessIntent,
  ReadinessSnapshot,
  SetupFixtureTestResult
} from '../common/types/readiness'
import type {
  SettingsModelOperationResult,
  SettingsModelRevealResult,
  SettingsModelSnapshot,
  SettingsWhisperModelId
} from '../common/types/settingsModels'
import type {
  SettingsOpenAiCredentialResult,
  SettingsOpenAiCredentialSnapshot
} from '../common/types/settingsCredential'
import type {
  ShortcutAction,
  ShortcutMutationResult,
  ShortcutSnapshot,
  ShortcutSuspensionResult
} from '../common/types/shortcuts'
import type {
  SessionCancelPayload,
  SessionExitPayload,
  SessionMessageActionPayload,
  SessionMessageBoundsPayload,
  SessionMessagePayload,
  SessionRecordingLivePayload,
  SessionStartPayload,
  SessionStopPayload,
  SessionVoiceFeaturesPayload
} from '../common/types/transcriptionSession'
import type { InsertNudgeAction, InsertNudgeState } from '../common/types/insertNudge'
import type { ElectronPreload } from './index.d'

// Custom APIs for renderer
const api: ElectronPreload = {
  onSessionStart: (callback: (payload: SessionStartPayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionStartPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.START_RECORDING, listener)
    return () => ipcRenderer.removeListener(IpcChannels.START_RECORDING, listener)
  },
  onSessionStop: (callback: (payload: SessionStopPayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionStopPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.STOP_RECORDING, listener)
    return () => ipcRenderer.removeListener(IpcChannels.STOP_RECORDING, listener)
  },
  onSessionCancel: (callback: (payload: SessionCancelPayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionCancelPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.CANCEL_TRANSCRIPTION, listener)
    return () => ipcRenderer.removeListener(IpcChannels.CANCEL_TRANSCRIPTION, listener)
  },
  onSessionExitRequest: (callback: (payload: SessionExitPayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionExitPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.OVERLAY_EXIT_REQUEST, listener)
    return () => ipcRenderer.removeListener(IpcChannels.OVERLAY_EXIT_REQUEST, listener)
  },
  onSessionFinalizing: (callback: (payload: SessionExitPayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionExitPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.OVERLAY_FINALIZING, listener)
    return () => ipcRenderer.removeListener(IpcChannels.OVERLAY_FINALIZING, listener)
  },
  onSessionRecordingLive: (
    callback: (payload: SessionRecordingLivePayload) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionRecordingLivePayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.OVERLAY_RECORDING_LIVE, listener)
    return () => ipcRenderer.removeListener(IpcChannels.OVERLAY_RECORDING_LIVE, listener)
  },
  onSessionVoiceFeatures: (
    callback: (payload: SessionVoiceFeaturesPayload) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionVoiceFeaturesPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.OVERLAY_VOICE_FEATURES, listener)
    return () => ipcRenderer.removeListener(IpcChannels.OVERLAY_VOICE_FEATURES, listener)
  },
  sendSessionExitComplete: (payload: SessionExitPayload): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_EXIT_COMPLETE, payload),
  sendOverlayV2Ready: (): void => ipcRenderer.send(IpcChannels.OVERLAY_V2_READY),
  setOverlayV2Interactive: (interactive: boolean): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_SET_INTERACTIVE, { interactive }),
  onOverlayV2InteractiveChanged: (
    callback: (payload: OverlayInteractiveStatePayload) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: OverlayInteractiveStatePayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.OVERLAY_V2_INTERACTIVE_CHANGED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.OVERLAY_V2_INTERACTIVE_CHANGED, listener)
  },
  setOverlayV2Layout: (layout: OverlayLayout): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_SET_LAYOUT, layout),
  beginOverlayV2Drag: (sessionId: string): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_BEGIN_DRAG, { sessionId }),
  endOverlayV2Drag: (sessionId: string): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_END_DRAG, { sessionId }),
  getOverlayDisplayMetrics: (layout: OverlayLayout): Promise<OverlayDisplayMetrics | null> =>
    ipcRenderer.invoke(IpcChannels.GET_OVERLAY_DISPLAY_METRICS, layout),
  setOverlayV2MenuState: (payload: OverlayMenuStatePayload): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_MENU_STATE, payload),
  onOverlayV2CloseMenu: (callback: (payload: OverlayMenuClosePayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: OverlayMenuClosePayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.OVERLAY_V2_CLOSE_MENU, listener)
    return () => ipcRenderer.removeListener(IpcChannels.OVERLAY_V2_CLOSE_MENU, listener)
  },
  sendOverlayV2SessionAction: (payload: OverlaySessionActionPayload): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_SESSION_ACTION, payload),
  openOverlayAppView: (sessionId: string, view: OverlayAppView): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_OPEN_APP_VIEW, { sessionId, view }),
  onSessionMessage: (callback: (payload: SessionMessagePayload) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SessionMessagePayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.TRANSCRIPTION_ERROR, listener)
    ipcRenderer.on(IpcChannels.TRANSCRIPTION_WARNING, listener)
    return () => {
      ipcRenderer.removeListener(IpcChannels.TRANSCRIPTION_ERROR, listener)
      ipcRenderer.removeListener(IpcChannels.TRANSCRIPTION_WARNING, listener)
    }
  },
  setOverlayV2MessageBounds: (payload: SessionMessageBoundsPayload): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_MESSAGE_BOUNDS, payload),
  sendOverlayV2MessageAction: (payload: SessionMessageActionPayload): void =>
    ipcRenderer.send(IpcChannels.OVERLAY_V2_MESSAGE_ACTION, payload),
  cancelModelDownload: (modelId: OnboardingWhisperModelId) =>
    ipcRenderer.invoke(IpcChannels.CANCEL_MODEL_DOWNLOAD, modelId),

  // Settings and Provider Management
  getSetting: (key: SettingsKey): Promise<unknown> =>
    ipcRenderer.invoke(IpcChannels.GET_SETTING, key),
  setSetting: (key: SettingsKey, value: unknown): Promise<IpcResponse> =>
    ipcRenderer.invoke(IpcChannels.SET_SETTING, key, value),
  getSettingsShortcuts: (): Promise<ShortcutSnapshot> =>
    ipcRenderer.invoke(IpcChannels.GET_SETTINGS_SHORTCUTS),
  updateSettingsShortcut: (
    action: ShortcutAction,
    accelerator: string
  ): Promise<ShortcutMutationResult> =>
    ipcRenderer.invoke(IpcChannels.UPDATE_SETTINGS_SHORTCUT, action, accelerator),
  resetSettingsShortcuts: (): Promise<ShortcutMutationResult> =>
    ipcRenderer.invoke(IpcChannels.RESET_SETTINGS_SHORTCUTS),
  suspendShortcutsForCapture: (): Promise<ShortcutSuspensionResult> =>
    ipcRenderer.invoke(IpcChannels.SUSPEND_SHORTCUTS_FOR_CAPTURE),
  resumeShortcutsAfterCapture: (token: number): Promise<ShortcutSnapshot> =>
    ipcRenderer.invoke(IpcChannels.RESUME_SHORTCUTS_AFTER_CAPTURE, token),
  onSettingsShortcutsChanged: (callback: (snapshot: ShortcutSnapshot) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: ShortcutSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on(IpcChannels.SETTINGS_SHORTCUTS_CHANGED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.SETTINGS_SHORTCUTS_CHANGED, listener)
  },
  getSettingsModels: (): Promise<SettingsModelSnapshot> =>
    ipcRenderer.invoke(IpcChannels.GET_SETTINGS_MODELS),
  startSettingsModelInstall: (
    modelId: SettingsWhisperModelId
  ): Promise<SettingsModelOperationResult> =>
    ipcRenderer.invoke(IpcChannels.START_SETTINGS_MODEL_INSTALL, modelId),
  retrySettingsModelInstall: (
    modelId: SettingsWhisperModelId
  ): Promise<SettingsModelOperationResult> =>
    ipcRenderer.invoke(IpcChannels.RETRY_SETTINGS_MODEL_INSTALL, modelId),
  uninstallSettingsModel: (
    modelId: SettingsWhisperModelId
  ): Promise<SettingsModelOperationResult> =>
    ipcRenderer.invoke(IpcChannels.UNINSTALL_SETTINGS_MODEL, modelId),
  selectSettingsTranscriptionModel: (modelId: string): Promise<SettingsModelOperationResult> =>
    ipcRenderer.invoke(IpcChannels.SELECT_SETTINGS_TRANSCRIPTION_MODEL, modelId),
  revealSettingsModel: (modelId: SettingsWhisperModelId): Promise<SettingsModelRevealResult> =>
    ipcRenderer.invoke(IpcChannels.REVEAL_SETTINGS_MODEL, modelId),
  onSettingsModelsChanged: (callback: (snapshot: SettingsModelSnapshot) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: SettingsModelSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on(IpcChannels.SETTINGS_MODELS_CHANGED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.SETTINGS_MODELS_CHANGED, listener)
  },
  getSettingsOpenAiCredential: (): Promise<SettingsOpenAiCredentialSnapshot> =>
    ipcRenderer.invoke(IpcChannels.GET_SETTINGS_OPENAI_CREDENTIAL),
  validateAndSaveSettingsOpenAiKey: (apiKey: string): Promise<SettingsOpenAiCredentialResult> =>
    ipcRenderer.invoke(IpcChannels.VALIDATE_SAVE_SETTINGS_OPENAI_KEY, apiKey),
  deleteSettingsOpenAiKey: (): Promise<SettingsOpenAiCredentialResult> =>
    ipcRenderer.invoke(IpcChannels.DELETE_SETTINGS_OPENAI_KEY),
  onSettingsOpenAiCredentialChanged: (
    callback: (snapshot: SettingsOpenAiCredentialSnapshot) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: SettingsOpenAiCredentialSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on(IpcChannels.SETTINGS_OPENAI_CREDENTIAL_CHANGED, listener)
    return () =>
      ipcRenderer.removeListener(IpcChannels.SETTINGS_OPENAI_CREDENTIAL_CHANGED, listener)
  },
  // History Management
  getAllHistory: (): Promise<GetAllHistoryResponse> =>
    ipcRenderer.invoke(IpcChannels.GET_ALL_HISTORY),

  saveHistoryItem: (transcript: string): Promise<SaveHistoryResponse> =>
    ipcRenderer.invoke(IpcChannels.SAVE_HISTORY_ITEM, transcript),

  updateHistoryItem: (id: string, editedText: string): Promise<UpdateHistoryResponse> =>
    ipcRenderer.invoke(IpcChannels.UPDATE_HISTORY_ITEM, id, editedText),

  autosaveHistoryItem: (
    id: string,
    editedText: string,
    editorState: string,
    formattedText: string,
    flush = false
  ): void =>
    ipcRenderer.send(
      IpcChannels.AUTOSAVE_HISTORY_ITEM,
      id,
      editedText,
      editorState,
      formattedText,
      flush
    ),

  getHistoryItem: (id: string): Promise<GetHistoryItemResponse> =>
    ipcRenderer.invoke(IpcChannels.GET_HISTORY_ITEM, id),

  deleteHistoryItem: (
    id: string
  ): Promise<{ status: 'success' | 'error'; code?: string; message?: string }> =>
    ipcRenderer.invoke(IpcChannels.DELETE_HISTORY_ITEM, id),

  clearHistory: (): Promise<ClearHistoryResponse> => ipcRenderer.invoke(IpcChannels.CLEAR_HISTORY),

  onTranscriptionSuccess: (callback): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on(IpcChannels.TRANSCRIPTION_SUCCESS, listener)
    return () => ipcRenderer.removeListener(IpcChannels.TRANSCRIPTION_SUCCESS, listener)
  },

  // Listen for transcript display in overlay editor
  onDisplayTranscriptInEditor: (
    callback: (payload: DisplayTranscriptPayload) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: DisplayTranscriptPayload): void =>
      callback(payload)
    ipcRenderer.on(IpcChannels.DISPLAY_TRANSCRIPT_IN_EDITOR, listener)
    // Return cleanup function
    return () => {
      ipcRenderer.removeListener(IpcChannels.DISPLAY_TRANSCRIPT_IN_EDITOR, listener)
    }
  },

  // Prompts management
  getPrompts: (): Promise<{ status: string; data?: unknown }> =>
    ipcRenderer.invoke(IpcChannels.GET_PROMPTS),
  savePrompt: (prompt: unknown): Promise<IpcResponse> =>
    ipcRenderer.invoke(IpcChannels.SAVE_PROMPT, prompt),
  togglePromptAuto: (id: string, on: boolean): Promise<{ status: string; error?: string }> =>
    ipcRenderer.invoke(IpcChannels.TOGGLE_PROMPT_AUTO, id, on),

  // Delete a prompt by id
  deletePrompt: (id: string): Promise<{ status: string; message?: string; code?: string }> =>
    ipcRenderer.invoke(IpcChannels.DELETE_PROMPT, id),

  // Reset prompts to defaults
  resetPromptsToDefaults: (): Promise<{ status: string; message?: string }> =>
    ipcRenderer.invoke(IpcChannels.RESET_PROMPTS_TO_DEFAULTS),

  onHistoryUpdated: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(IpcChannels.HISTORY_UPDATED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.HISTORY_UPDATED, listener)
  },

  getAllInstalledApps: (): Promise<{ appName: string; bundleId: string; iconPath?: string }[]> =>
    ipcRenderer.invoke(IpcChannels.GET_ALL_INSTALLED_APPS),

  // Theme Management
  setThemePreference: (theme: 'light' | 'dark' | 'system'): Promise<IpcResponse> =>
    ipcRenderer.invoke(IpcChannels.SET_THEME_PREFERENCE, theme),

  // User Manual Selections
  setUserPromptSelection: (promptId: string | null): Promise<{ status: string }> =>
    ipcRenderer.invoke(IpcChannels.SET_USER_PROMPT_SELECTION, promptId),
  setActiveTranscriptionPrompt: (promptId: string | null): Promise<{ status: string }> =>
    ipcRenderer.invoke(IpcChannels.SET_ACTIVE_TRANSCRIPTION_PROMPT, promptId),

  // Phase 4: Transcription model management
  getAvailableTranscriptionModels: (): Promise<
    Array<{
      id: string
      name: string
      provider: 'local' | 'openai'
      description: string
      available: boolean
    }>
  > => ipcRenderer.invoke(IpcChannels.GET_AVAILABLE_TRANSCRIPTION_MODELS),
  hasAvailableSelectedTranscriptionModel: (): Promise<boolean> =>
    ipcRenderer.invoke(IpcChannels.HAS_AVAILABLE_SELECTED_TRANSCRIPTION_MODEL),
  getReadiness: (intent: ReadinessIntent): Promise<ReadinessSnapshot> =>
    ipcRenderer.invoke(IpcChannels.GET_READINESS, intent),
  getDefaultMicrophoneName: (): Promise<DefaultMicrophoneNameResult> =>
    ipcRenderer.invoke(IpcChannels.GET_DEFAULT_MICROPHONE_NAME),
  runSetupFixtureTest: (): Promise<SetupFixtureTestResult> =>
    ipcRenderer.invoke(IpcChannels.RUN_SETUP_FIXTURE_TEST),

  getOnboardingSnapshot: (): Promise<OnboardingLiveProbeSnapshot> =>
    ipcRenderer.invoke(IpcChannels.GET_ONBOARDING_SNAPSHOT),
  onOnboardingSnapshotChanged: (
    callback: (snapshot: OnboardingLiveProbeSnapshot) => void
  ): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: OnboardingLiveProbeSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on(IpcChannels.ONBOARDING_SNAPSHOT_CHANGED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.ONBOARDING_SNAPSHOT_CHANGED, listener)
  },
  chooseOnboardingProvider: (
    choice: OnboardingProviderChoice
  ): Promise<OnboardingLiveProbeSnapshot> =>
    ipcRenderer.invoke(IpcChannels.CHOOSE_ONBOARDING_PROVIDER, choice),
  validateAndSaveOnboardingOpenAiKey: (apiKey: string): Promise<ValidateAndSaveOpenAiKeyResult> =>
    ipcRenderer.invoke(IpcChannels.VALIDATE_SAVE_ONBOARDING_OPENAI_KEY, apiKey),
  startOnboardingModelInstall: (
    modelId: OnboardingWhisperModelId
  ): Promise<StartModelInstallResult> =>
    ipcRenderer.invoke(IpcChannels.START_ONBOARDING_MODEL_INSTALL, modelId),
  onOnboardingModelJobChanged: (callback: (job: ModelInstallJobSnapshot) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, job: ModelInstallJobSnapshot): void => callback(job)
    ipcRenderer.on(IpcChannels.ONBOARDING_MODEL_JOB_CHANGED, listener)
    return () => ipcRenderer.removeListener(IpcChannels.ONBOARDING_MODEL_JOB_CHANGED, listener)
  },
  openOnboardingPermissionSettings: (
    kind: OnboardingPermissionKind
  ): Promise<{ status: 'success' | 'error'; code?: string; message?: string }> =>
    ipcRenderer.invoke(IpcChannels.OPEN_ONBOARDING_PERMISSION_SETTINGS, kind),
  openPermissionRecoverySettings: (
    kind: OnboardingPermissionKind
  ): Promise<OpenPermissionSettingsResult> =>
    ipcRenderer.invoke(IpcChannels.OPEN_PERMISSION_RECOVERY_SETTINGS, kind),
  relaunchForAccessibility: (): Promise<{
    status: 'success' | 'error'
    code?: string
    message?: string
  }> => ipcRenderer.invoke(IpcChannels.RELAUNCH_FOR_ACCESSIBILITY),
  relaunchSettingsForAccessibility: (): Promise<{
    status: 'success' | 'error'
    code?: string
    message?: string
  }> => ipcRenderer.invoke(IpcChannels.RELAUNCH_SETTINGS_FOR_ACCESSIBILITY),
  rebindOnboardingStartHotkey: (accelerator: string): Promise<RebindStartHotkeyResult> =>
    ipcRenderer.invoke(IpcChannels.REBIND_ONBOARDING_START_HOTKEY, accelerator),
  armOnboardingTry: (mode: OnboardingTryMode): Promise<ArmOnboardingTryResult> =>
    ipcRenderer.invoke(IpcChannels.ARM_ONBOARDING_TRY, mode),
  disarmOnboardingTry: (): Promise<{ status: 'success' | 'error'; code?: string }> =>
    ipcRenderer.invoke(IpcChannels.DISARM_ONBOARDING_TRY),
  retryOnboardingTry: (): Promise<ArmOnboardingTryResult> =>
    ipcRenderer.invoke(IpcChannels.RETRY_ONBOARDING_TRY),
  onOnboardingTryEvent: (callback: (event: OnboardingTryEvent) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, event: OnboardingTryEvent): void => callback(event)
    ipcRenderer.on(IpcChannels.ONBOARDING_TRY_EVENT, listener)
    return () => ipcRenderer.removeListener(IpcChannels.ONBOARDING_TRY_EVENT, listener)
  },
  openOnboardingSettings: (): Promise<{ status: 'success' | 'error'; code?: string }> =>
    ipcRenderer.invoke(IpcChannels.OPEN_ONBOARDING_SETTINGS),
  copyOnboardingText: (text: string): Promise<{ status: 'success' | 'error'; code?: string }> =>
    ipcRenderer.invoke(IpcChannels.COPY_ONBOARDING_TEXT, text),
  completeOnboarding: (): Promise<CompleteOnboardingResult> =>
    ipcRenderer.invoke(IpcChannels.COMPLETE_ONBOARDING),
  getReviewInsertOffer: (): Promise<{ show: boolean }> =>
    ipcRenderer.invoke(IpcChannels.GET_REVIEW_INSERT_OFFER),
  dismissReviewInsertOffer: (): Promise<{ status: 'success' | 'error' }> =>
    ipcRenderer.invoke(IpcChannels.DISMISS_REVIEW_INSERT_OFFER),
  setOnboardingWindowHeight: (
    height: OnboardingWindowHeight
  ): Promise<{ status: 'success' | 'error'; code?: string }> =>
    ipcRenderer.invoke(IpcChannels.SET_ONBOARDING_WINDOW_HEIGHT, height),

  openExternalLink: (url: string) => ipcRenderer.invoke(IpcChannels.OPEN_EXTERNAL_LINK, url),

  // Insert nudge (authorized for the nudge window only)
  getInsertNudgeState: (): Promise<InsertNudgeState | null> =>
    ipcRenderer.invoke(IpcChannels.INSERT_NUDGE_GET_STATE),
  onInsertNudgeState: (callback: (state: InsertNudgeState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: InsertNudgeState): void => callback(state)
    ipcRenderer.on(IpcChannels.INSERT_NUDGE_STATE, listener)
    return () => ipcRenderer.removeListener(IpcChannels.INSERT_NUDGE_STATE, listener)
  },
  sendInsertNudgeAction: (action: InsertNudgeAction): void =>
    ipcRenderer.send(IpcChannels.INSERT_NUDGE_ACTION, { action }),

  // Window Controls
  minimizeWindow: (): void => ipcRenderer.send(IpcChannels.MINIMIZE_WINDOW),
  maximizeWindow: (): void => ipcRenderer.send(IpcChannels.MAXIMIZE_WINDOW)
}

// Every Saywave window enables context isolation. Without it, exposing the API on the page's own
// global would hand it to any script in the page, so refuse instead of falling back.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch {
    console.error('[Preload] Failed to expose the application API')
  }
} else {
  console.error('[Preload] Context isolation is disabled; the application API was not exposed')
}
