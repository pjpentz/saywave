import {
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
  OverlayMenuStatePayload,
  OverlayMenuClosePayload,
  OverlaySessionActionPayload,
  ModelManagementResponse
} from '../common/ipcEvents'
import type { OverlayLayout } from '../common/overlayGeometry'
import type { InsertNudgeAction, InsertNudgeState } from '../common/types/insertNudge'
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

export interface ElectronPreload {
  onSessionStart: (callback: (payload: SessionStartPayload) => void) => () => void
  onSessionStop: (callback: (payload: SessionStopPayload) => void) => () => void
  onSessionCancel: (callback: (payload: SessionCancelPayload) => void) => () => void
  onSessionExitRequest: (callback: (payload: SessionExitPayload) => void) => () => void
  onSessionFinalizing: (callback: (payload: SessionExitPayload) => void) => () => void
  /** Main-owned capture reports that audio is flowing for the session. */
  onSessionRecordingLive: (callback: (payload: SessionRecordingLivePayload) => void) => () => void
  /** Bounded visualizer levels from main-owned capture; never audio. */
  onSessionVoiceFeatures: (callback: (payload: SessionVoiceFeaturesPayload) => void) => () => void
  sendSessionExitComplete: (payload: SessionExitPayload) => void
  sendOverlayV2Ready: () => void
  setOverlayV2Interactive: (interactive: boolean) => void
  onOverlayV2InteractiveChanged: (
    callback: (payload: OverlayInteractiveStatePayload) => void
  ) => () => void
  setOverlayV2Layout: (layout: OverlayLayout) => void
  beginOverlayV2Drag: (sessionId: string) => void
  endOverlayV2Drag: (sessionId: string) => void
  getOverlayDisplayMetrics: (layout: OverlayLayout) => Promise<OverlayDisplayMetrics | null>
  setOverlayV2MenuState: (payload: OverlayMenuStatePayload) => void
  onOverlayV2CloseMenu: (callback: (payload: OverlayMenuClosePayload) => void) => () => void
  sendOverlayV2SessionAction: (payload: OverlaySessionActionPayload) => void
  openOverlayAppView: (sessionId: string, view: OverlayAppView) => void
  onSessionMessage: (callback: (payload: SessionMessagePayload) => void) => () => void
  setOverlayV2MessageBounds: (payload: SessionMessageBoundsPayload) => void
  sendOverlayV2MessageAction: (payload: SessionMessageActionPayload) => void
  cancelModelDownload: (
    modelId: OnboardingWhisperModelId
  ) => Promise<ModelManagementResponse<boolean>>
  getSetting: (key: SettingsKey) => Promise<unknown>
  setSetting: (key: SettingsKey, value: unknown) => Promise<IpcResponse>
  getSettingsShortcuts: () => Promise<ShortcutSnapshot>
  updateSettingsShortcut: (
    action: ShortcutAction,
    accelerator: string
  ) => Promise<ShortcutMutationResult>
  resetSettingsShortcuts: () => Promise<ShortcutMutationResult>
  suspendShortcutsForCapture: () => Promise<ShortcutSuspensionResult>
  resumeShortcutsAfterCapture: (token: number) => Promise<ShortcutSnapshot>
  onSettingsShortcutsChanged: (callback: (snapshot: ShortcutSnapshot) => void) => () => void
  getSettingsModels: () => Promise<SettingsModelSnapshot>
  startSettingsModelInstall: (
    modelId: SettingsWhisperModelId
  ) => Promise<SettingsModelOperationResult>
  retrySettingsModelInstall: (
    modelId: SettingsWhisperModelId
  ) => Promise<SettingsModelOperationResult>
  uninstallSettingsModel: (modelId: SettingsWhisperModelId) => Promise<SettingsModelOperationResult>
  selectSettingsTranscriptionModel: (modelId: string) => Promise<SettingsModelOperationResult>
  revealSettingsModel: (modelId: SettingsWhisperModelId) => Promise<SettingsModelRevealResult>
  onSettingsModelsChanged: (callback: (snapshot: SettingsModelSnapshot) => void) => () => void
  getSettingsOpenAiCredential: () => Promise<SettingsOpenAiCredentialSnapshot>
  validateAndSaveSettingsOpenAiKey: (apiKey: string) => Promise<SettingsOpenAiCredentialResult>
  deleteSettingsOpenAiKey: () => Promise<SettingsOpenAiCredentialResult>
  onSettingsOpenAiCredentialChanged: (
    callback: (snapshot: SettingsOpenAiCredentialSnapshot) => void
  ) => () => void

  // History Management
  getAllHistory: () => Promise<GetAllHistoryResponse>
  saveHistoryItem: (transcript: string) => Promise<SaveHistoryResponse>
  updateHistoryItem: (id: string, editedText: string) => Promise<UpdateHistoryResponse>
  autosaveHistoryItem: (
    id: string,
    editedText: string,
    editorState: string,
    formattedText: string,
    flush?: boolean
  ) => void
  getHistoryItem: (id: string) => Promise<GetHistoryItemResponse>
  deleteHistoryItem: (
    id: string
  ) => Promise<{ status: 'success' | 'error'; code?: string; message?: string }>
  clearHistory: () => Promise<ClearHistoryResponse>
  onTranscriptionSuccess: (callback: () => void) => () => void

  // Review editor
  onDisplayTranscriptInEditor: (callback: (payload: DisplayTranscriptPayload) => void) => () => void

  // Remove Link URL Prompt methods
  // sendRequestLinkUrl(): void
  // sendSubmitLinkUrl(payload: SubmitLinkPayload): void
  // onReceiveLinkUrl(callback: (payload: ReceiveLinkPayload) => void): () => void

  // Prompts management
  getPrompts: () => Promise<{ status: string; data?: unknown }>
  savePrompt: (prompt: unknown) => Promise<IpcResponse>
  togglePromptAuto: (id: string, on: boolean) => Promise<{ status: string; error?: string }>

  /**
   * Delete a prompt by id. Returns status and optional message/code.
   */
  deletePrompt: (id: string) => Promise<{ status: string; message?: string; code?: string }>

  /**
   * Reset all prompts to defaults
   */
  resetPromptsToDefaults: () => Promise<{ status: string; message?: string }>

  onHistoryUpdated: (callback: () => void) => () => void

  /**
   * Returns a list of all installed apps
   */
  getAllInstalledApps: () => Promise<{ appName: string; bundleId: string; iconPath?: string }[]>

  /**
   * Sets the application theme preference (light, dark, system) in the main process.
   */
  setThemePreference: (theme: 'light' | 'dark' | 'system') => Promise<IpcResponse>

  // User Manual Selections
  setUserPromptSelection: (promptId: string | null) => Promise<{ status: string }>
  setActiveTranscriptionPrompt: (promptId: string | null) => Promise<{ status: string }>

  // Phase 4: Transcription model management
  getAvailableTranscriptionModels: () => Promise<
    Array<{
      id: string
      name: string
      provider: 'local' | 'openai'
      description: string
      available: boolean
    }>
  >
  hasAvailableSelectedTranscriptionModel: () => Promise<boolean>
  getReadiness: (intent: ReadinessIntent) => Promise<ReadinessSnapshot>
  getDefaultMicrophoneName: () => Promise<DefaultMicrophoneNameResult>
  runSetupFixtureTest: () => Promise<SetupFixtureTestResult>

  // Phase 3 onboarding redesign
  getOnboardingSnapshot: () => Promise<OnboardingLiveProbeSnapshot>
  onOnboardingSnapshotChanged: (
    callback: (snapshot: OnboardingLiveProbeSnapshot) => void
  ) => () => void
  chooseOnboardingProvider: (
    choice: OnboardingProviderChoice
  ) => Promise<OnboardingLiveProbeSnapshot>
  validateAndSaveOnboardingOpenAiKey: (apiKey: string) => Promise<ValidateAndSaveOpenAiKeyResult>
  startOnboardingModelInstall: (
    modelId: OnboardingWhisperModelId
  ) => Promise<StartModelInstallResult>
  onOnboardingModelJobChanged: (callback: (job: ModelInstallJobSnapshot) => void) => () => void
  openOnboardingPermissionSettings: (
    kind: OnboardingPermissionKind
  ) => Promise<{ status: 'success' | 'error'; code?: string; message?: string }>
  openPermissionRecoverySettings: (
    kind: OnboardingPermissionKind
  ) => Promise<OpenPermissionSettingsResult>
  relaunchForAccessibility: () => Promise<{
    status: 'success' | 'error'
    code?: string
    message?: string
  }>
  relaunchSettingsForAccessibility: () => Promise<{
    status: 'success' | 'error'
    code?: string
    message?: string
  }>
  rebindOnboardingStartHotkey: (accelerator: string) => Promise<RebindStartHotkeyResult>
  armOnboardingTry: (mode: OnboardingTryMode) => Promise<ArmOnboardingTryResult>
  disarmOnboardingTry: () => Promise<{ status: 'success' | 'error'; code?: string }>
  retryOnboardingTry: () => Promise<ArmOnboardingTryResult>
  onOnboardingTryEvent: (callback: (event: OnboardingTryEvent) => void) => () => void
  openOnboardingSettings: () => Promise<{ status: 'success' | 'error'; code?: string }>
  copyOnboardingText: (text: string) => Promise<{ status: 'success' | 'error'; code?: string }>
  completeOnboarding: () => Promise<CompleteOnboardingResult>
  getReviewInsertOffer: () => Promise<{ show: boolean }>
  dismissReviewInsertOffer: () => Promise<{ status: 'success' | 'error' }>
  setOnboardingWindowHeight: (
    height: OnboardingWindowHeight
  ) => Promise<{ status: 'success' | 'error'; code?: string }>

  openExternalLink: (url: string) => Promise<{ status: 'success' | 'error'; code?: string }>

  // Insert nudge
  getInsertNudgeState: () => Promise<InsertNudgeState | null>
  onInsertNudgeState: (callback: (state: InsertNudgeState) => void) => () => void
  sendInsertNudgeAction: (action: InsertNudgeAction) => void

  // Window Controls
  minimizeWindow: () => void
  maximizeWindow: () => void
}

declare global {
  interface Window {
    api: ElectronPreload
  }
}
