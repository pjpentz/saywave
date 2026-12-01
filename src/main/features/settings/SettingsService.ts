import type { Options } from 'electron-store'

import { SettingsKeys, type ProviderKeyStatus } from '@common/ipcEvents'
import { isValidHotkeyAccelerator } from '@common/shortcutAccelerator'
import type { Prompt } from '@common/types/prompts'
import {
  DEFAULT_OPENAI_REFINEMENT_MODEL,
  OPENAI_TRANSCRIPTION_MODEL,
  API_KEY_NAMES,
  type ApiKeyName
} from '@common/constants'
import type { AiProviderType } from '@common/types/aiProviders'
import { isOverlayRecordingLayout } from '@common/overlayGeometry'
import { DEFAULT_SHORTCUT_VALUES, type ShortcutValues } from '@common/types/shortcuts'
import {
  DEFAULT_ONBOARDING_SEMANTIC_STATE,
  isOnboardingSemanticState
} from '@common/types/onboarding'
import {
  DEFAULT_VISUALIZER_PALETTE_ID,
  DEFAULT_VISUALIZER_STYLE_ID,
  isVisualizerPaletteId,
  isVisualizerStyleId
} from '@common/types/visualizer'
import {
  isBoundedString,
  isNullableBoundedIdentifier,
  isPromptPayload,
  MAX_PROMPT_COUNT
} from '@common/rendererPayloadValidation'

import type { SecureStorageService } from '../../services/SecureStorageService'
import { DEFAULT_PROMPTS, PREVIOUS_DEFAULT_PROMPT_TEXT } from './DefaultPrompts'
import { DEFAULT_SETTINGS, type Settings } from './Settings'

const BOOLEAN_SETTING_KEYS = [
  SettingsKeys.MARKDOWN_LIVE_PREVIEW,
  SettingsKeys.AI_EDITING,
  SettingsKeys.PLAY_SOUNDS
] as const

/**
 * Type for electron-store instance with our settings
 */
export interface SettingsStore {
  get<K extends keyof Settings>(key: K, defaultValue?: Settings[K]): Settings[K]
  set<K extends keyof Settings>(key: K, value: Settings[K]): void
  store: Settings
  path?: string
}

export interface ActiveTranscriptionModelSelection {
  modelId: string
  revision: number
}

export interface SettingsServiceOptions {
  /** Test-only seam; production keeps electron-store as the backing store. */
  store?: SettingsStore
  storeFactory?: () => Promise<SettingsStore>
}

const isPrompt = (value: unknown): value is Prompt => isPromptPayload(value)

/** Refinement models no longer offered at all; a persisted selection falls back to the default. */
const REMOVED_OPENAI_REFINEMENT_MODELS: ReadonlySet<string> = new Set([
  'gpt-3.5-turbo',
  'gpt-4',
  'gpt-4-turbo',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano'
])

/**
 * Retired refinement models with a direct successor. Mapping by tier keeps the user's choice
 * instead of silently resetting it to the default after an upgrade.
 */
const RENAMED_OPENAI_REFINEMENT_MODELS: ReadonlyMap<string, string> = new Map([
  ['gpt-5.6-luna', 'gpt-6-luna'],
  ['gpt-5.6-terra', 'gpt-6-sol'],
  ['gpt-5.6-sol', 'gpt-6.1-sol']
])

/** The current model a persisted refinement selection should use, or undefined when unchanged. */
const migratedRefinementModel = (model: unknown): string | undefined => {
  if (typeof model !== 'string') return undefined
  const renamed = RENAMED_OPENAI_REFINEMENT_MODELS.get(model)
  if (renamed) return renamed
  return REMOVED_OPENAI_REFINEMENT_MODELS.has(model) ? DEFAULT_OPENAI_REFINEMENT_MODEL : undefined
}

const isApiKeyStatusRecord = (value: unknown): value is Record<AiProviderType, ProviderKeyStatus> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 1 &&
  ['configured', 'not-configured', 'unknown'].includes(
    (value as Record<string, unknown>).openai as string
  ) &&
  Object.prototype.hasOwnProperty.call(value, 'openai')

const isProviderKeyStatus = (value: unknown): value is ProviderKeyStatus =>
  value === 'configured' || value === 'not-configured' || value === 'unknown'

/** Mirrors onboarding's ephemeral hint format exactly: a fixed "sk-…" prefix plus the last four. */
const buildOpenAiKeyHint = (key: string): string =>
  key.length >= 4 ? `sk-…${key.slice(-4)}` : 'sk-…••••'

const MAX_OPENAI_KEY_HINT_LENGTH = 32

/**
 * Service for managing application settings
 * Uses electron-store for general settings and SecureStorageService for sensitive data
 */
export class SettingsService {
  private store!: SettingsStore
  private secureStorage: SecureStorageService
  private activeTranscriptionModelRevision = 0
  /** Whether anything was persisted before this run, read before migrations write. */
  private profileExistedBeforeInit = false

  constructor(
    secureStorage: SecureStorageService,
    private readonly options: SettingsServiceOptions = {}
  ) {
    this.secureStorage = secureStorage
    // Do not call initializeStore here; use init() instead
  }

  /**
   * Public async initializer to ensure store is ready before use
   */
  public async init(): Promise<void> {
    await this.initializeStore()
  }

  /**
   * Initialize the electron-store instance
   */
  private async initializeStore(): Promise<void> {
    if (this.options.store) {
      this.store = this.options.store
    } else if (this.options.storeFactory) {
      this.store = await this.options.storeFactory()
    } else {
      const { default: Store } = await import('electron-store')
      const options: Options<Settings> = {
        name: 'settings' // This will create a 'settings.json' in the app's config directory
      }
      this.store = new Store(options) as unknown as SettingsStore
    }
    // Captured before any migration writes, so it still describes what was on disk.
    this.profileExistedBeforeInit = Object.keys(this.store.store as object).length > 0

    this.migrateStopInsertHotkey()
    this.migrateInvalidScalarSettings()
    this.migrateUnsupportedAiProvider()
    this.migrateInvalidApiKeyStatus()
    this.migrateRemovedOpenAiModels()
    this.migrateRemovedLocalLlamaModel()
    this.migrateInvalidVisualizerSettings()
    this.migrateInvalidOverlayLayout()
    this.migrateInvalidPrompts()
    this.migrateRevisedDefaultPrompts()
    this.migrateOnboardingSemanticState()
  }

  /**
   * Stop & Insert became distinct from idle Start in 3.9. Copy the stored
   * Start value before shortcut repair so a valid legacy binding stays exactly
   * as it was, while malformed values take the same deterministic repair path
   * as every other scalar setting.
   */
  private migrateStopInsertHotkey(): void {
    const persisted = this.store.store as unknown as Record<string, unknown>
    if (Object.prototype.hasOwnProperty.call(persisted, SettingsKeys.HOTKEY_STOP_INSERT)) return

    const legacyStart = persisted[SettingsKeys.HOTKEY_START]
    this.store.set(
      SettingsKeys.HOTKEY_STOP_INSERT,
      typeof legacyStart === 'string' ? legacyStart : DEFAULT_SHORTCUT_VALUES.stopInsert
    )
  }

  /** Migrate persisted selections that are no longer shown or supported. */
  private migrateRemovedOpenAiModels(): void {
    const refinementKeys = [
      SettingsKeys.OPENAI_MODEL_NAME,
      SettingsKeys.USER_SELECTED_MODEL
    ] as const

    for (const key of refinementKeys) {
      const migrated = migratedRefinementModel(this.store.get(key, DEFAULT_SETTINGS[key]))
      if (migrated) this.store.set(key, migrated)
    }

    // A transform's model is validated against the current list, so a retired ID left in place
    // would make prompt repair drop the whole transform. Rewrite it first; this runs before
    // migrateInvalidPrompts.
    const storedPrompts = this.store.get(
      SettingsKeys.PROMPTS,
      DEFAULT_SETTINGS[SettingsKeys.PROMPTS]
    ) as unknown
    if (Array.isArray(storedPrompts)) {
      let promptsChanged = false
      const prompts = storedPrompts.map((prompt: unknown) => {
        if (typeof prompt !== 'object' || prompt === null || !('model' in prompt)) return prompt
        const migrated = migratedRefinementModel(prompt.model)
        if (!migrated) return prompt
        promptsChanged = true
        return { ...prompt, model: migrated }
      })
      if (promptsChanged) this.store.set(SettingsKeys.PROMPTS, prompts as Prompt[])
    }

    const transcriptionModel = this.store.get(
      SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL,
      DEFAULT_SETTINGS[SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]
    )
    if (
      transcriptionModel === 'gpt-4o-transcribe' ||
      transcriptionModel === 'gpt-4o-mini-transcribe'
    ) {
      this.store.set(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, OPENAI_TRANSCRIPTION_MODEL)
    }
  }

  /** A removed local-transform selection must never leave transforms without a provider. */
  private migrateRemovedLocalLlamaModel(): void {
    const selectedModel = this.store.get(
      SettingsKeys.USER_SELECTED_MODEL,
      DEFAULT_SETTINGS[SettingsKeys.USER_SELECTED_MODEL]
    )
    if (selectedModel.startsWith('llama-')) {
      this.store.set(SettingsKeys.USER_SELECTED_MODEL, DEFAULT_OPENAI_REFINEMENT_MODEL)
      const credentialMetadata = this.store.get(
        SettingsKeys.API_KEY_STATUS,
        DEFAULT_SETTINGS[SettingsKeys.API_KEY_STATUS]
      ) as unknown
      const openAiConfigured =
        isApiKeyStatusRecord(credentialMetadata) && credentialMetadata.openai === 'configured'
      if (!openAiConfigured) {
        this.store.set(SettingsKeys.USER_SELECTED_PROMPT_ID, null)
        this.store.set(SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID, null)
      }
    }
  }

  /** Retired or malformed provider selections converge before any runtime provider lookup. */
  private migrateUnsupportedAiProvider(): void {
    const provider = this.store.get(SettingsKeys.ACTIVE_AI_PROVIDER, 'openai') as unknown
    if (provider !== 'openai') this.store.set(SettingsKeys.ACTIVE_AI_PROVIDER, 'openai')
  }

  /** Repair values written by older or malformed clients before exposing them. */
  private migrateInvalidVisualizerSettings(): void {
    const style = this.store.get(
      SettingsKeys.VISUALIZER_STYLE,
      DEFAULT_VISUALIZER_STYLE_ID
    ) as unknown
    if (!isVisualizerStyleId(style)) {
      this.store.set(SettingsKeys.VISUALIZER_STYLE, DEFAULT_VISUALIZER_STYLE_ID)
    }

    const palette = this.store.get(
      SettingsKeys.VISUALIZER_PALETTE,
      DEFAULT_VISUALIZER_PALETTE_ID
    ) as unknown
    if (!isVisualizerPaletteId(palette)) {
      this.store.set(SettingsKeys.VISUALIZER_PALETTE, DEFAULT_VISUALIZER_PALETTE_ID)
    }
  }

  private migrateInvalidOverlayLayout(): void {
    const layout = this.store.get(SettingsKeys.OVERLAY_RECORDING_LAYOUT, 'expanded') as unknown
    if (!isOverlayRecordingLayout(layout)) {
      this.store.set(SettingsKeys.OVERLAY_RECORDING_LAYOUT, 'expanded')
    }
  }

  private migrateInvalidPrompts(): void {
    const stored = this.store.get(SettingsKeys.PROMPTS, DEFAULT_SETTINGS[SettingsKeys.PROMPTS])
    const prompts = Array.isArray(stored) ? stored : []
    const seenIds = new Set<string>()
    const repaired = prompts.filter((prompt) => {
      if (!isPrompt(prompt) || prompt.id === 'general' || seenIds.has(prompt.id)) return false
      seenIds.add(prompt.id)
      return true
    })
    if (repaired.length !== prompts.length || !Array.isArray(stored)) {
      this.store.set(SettingsKeys.PROMPTS, repaired)
    }
  }

  /** Refresh known stock copy while preserving customized prompts and every prompt-level setting. */
  private migrateRevisedDefaultPrompts(): void {
    const stored = this.store.get(SettingsKeys.PROMPTS, DEFAULT_SETTINGS[SettingsKeys.PROMPTS])
    let changed = false
    const revised = stored.map((prompt) => {
      const previousText = PREVIOUS_DEFAULT_PROMPT_TEXT[prompt.id]
      if (!previousText || prompt.text !== previousText) return prompt

      const currentDefault = DEFAULT_PROMPTS.find((candidate) => candidate.id === prompt.id)
      if (!currentDefault) return prompt

      changed = true
      return { ...prompt, text: currentDefault.text }
    })

    if (changed) this.store.set(SettingsKeys.PROMPTS, revised)
  }

  private migrateInvalidScalarSettings(): void {
    const stringKeys = [
      SettingsKeys.MODEL_NAME,
      SettingsKeys.HOTKEY,
      SettingsKeys.HOTKEY_START,
      SettingsKeys.HOTKEY_STOP_INSERT,
      SettingsKeys.HOTKEY_STOP_EDIT,
      SettingsKeys.HOTKEY_CANCEL,
      SettingsKeys.OPENAI_MODEL_NAME,
      SettingsKeys.USER_SELECTED_MODEL,
      SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL
    ] as const
    for (const key of stringKeys) {
      const value = this.store.get(key, DEFAULT_SETTINGS[key])
      const isHotkey =
        key === SettingsKeys.HOTKEY ||
        key === SettingsKeys.HOTKEY_START ||
        key === SettingsKeys.HOTKEY_STOP_INSERT ||
        key === SettingsKeys.HOTKEY_STOP_EDIT ||
        key === SettingsKeys.HOTKEY_CANCEL
      if (
        typeof value !== 'string' ||
        value.length === 0 ||
        (isHotkey && !isValidHotkeyAccelerator(value))
      )
        this.store.set(key, DEFAULT_SETTINGS[key])
    }
    for (const key of BOOLEAN_SETTING_KEYS) {
      const value = this.store.get(key, DEFAULT_SETTINGS[key])
      if (typeof value !== 'boolean') this.store.set(key, DEFAULT_SETTINGS[key])
    }
    for (const key of [
      SettingsKeys.USER_SELECTED_PROMPT_ID,
      SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID
    ] as const) {
      const value = this.store.get(key, DEFAULT_SETTINGS[key])
      if (value !== null && typeof value !== 'string') this.store.set(key, DEFAULT_SETTINGS[key])
    }
    const theme = this.store.get(SettingsKeys.THEME, DEFAULT_SETTINGS[SettingsKeys.THEME])
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') {
      this.store.set(SettingsKeys.THEME, DEFAULT_SETTINGS[SettingsKeys.THEME])
    }
    // Unlike the required stringKeys above, an empty hint is the valid "none recorded" value.
    const openAiKeyHint = this.store.get(
      SettingsKeys.OPENAI_KEY_HINT,
      DEFAULT_SETTINGS[SettingsKeys.OPENAI_KEY_HINT]
    )
    if (!isBoundedString(openAiKeyHint, MAX_OPENAI_KEY_HINT_LENGTH)) {
      this.store.set(SettingsKeys.OPENAI_KEY_HINT, DEFAULT_SETTINGS[SettingsKeys.OPENAI_KEY_HINT])
    }
  }

  /**
   * This is intentionally metadata, not a Keychain probe. A profile that already
   * existed before this metadata did may still hold a key we cannot see without
   * asking the Keychain, so it stays `unknown` until the user saves, deletes, or
   * verifies one. A profile with nothing on disk has no such history: macOS leaves
   * Keychain items behind when an app is trashed, but an orphan the user never told
   * us about is not evidence of a configured key, so a first run reports
   * `not-configured` and shows the empty state.
   *
   * The raw persisted object is read directly because `store.get` would substitute
   * the default record and make an absent value indistinguishable from a stored one.
   */
  private migrateInvalidApiKeyStatus(): void {
    const persisted = this.store.store as unknown as Record<string, unknown>
    const status = persisted[SettingsKeys.API_KEY_STATUS]
    const fallback: ProviderKeyStatus = this.profileExistedBeforeInit ? 'unknown' : 'not-configured'
    const openai =
      typeof status === 'object' &&
      status !== null &&
      !Array.isArray(status) &&
      isProviderKeyStatus((status as Record<string, unknown>).openai)
        ? (status as Record<'openai', ProviderKeyStatus>).openai
        : fallback
    const canonical = { openai }
    if (!isApiKeyStatusRecord(status) || status.openai !== canonical.openai) {
      this.store.set(SettingsKeys.API_KEY_STATUS, canonical)
      // A repaired status that lands anywhere but `configured` must not leave a stale hint
      // for a key this migration just decided it can no longer vouch for.
      if (canonical.openai !== 'configured') {
        this.store.set(SettingsKeys.OPENAI_KEY_HINT, DEFAULT_SETTINGS[SettingsKeys.OPENAI_KEY_HINT])
      }
    }
  }

  /**
   * Migrate only semantic completion from the superseded wizard. Stored screens,
   * skips, and permission claims are intentionally ignored.
   */
  private migrateOnboardingSemanticState(): void {
    const persisted = this.store.store as unknown as Record<string, unknown>
    const semantic = persisted[SettingsKeys.ONBOARDING_SEMANTIC_STATE]
    if (isOnboardingSemanticState(semantic)) return

    const legacySetupCompleted = persisted.setupProgress === 'completed'
    this.store.set(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
      ...DEFAULT_ONBOARDING_SEMANTIC_STATE,
      completed: legacySetupCompleted
    })
  }

  /** Runtime guard for the untyped IPC boundary. */
  isSettingKey(key: unknown): key is keyof Settings {
    return typeof key === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)
  }

  /**
   * Get a setting value
   * @param key The setting key
   * @returns The setting value
   */
  getSetting<K extends keyof Settings>(key: K): Settings[K] {
    if (!this.store) {
      console.warn('SettingsService: Store not initialized, returning default value')
      return DEFAULT_SETTINGS[key]
    }
    return this.store.get(key, DEFAULT_SETTINGS[key])
  }

  /**
   * Set a setting value
   * @param key The setting key
   * @param value The new value
   */
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    if (!this.store) {
      console.warn('SettingsService: Store not initialized, setting will be lost')
      return
    }
    if (!this.isSettingValue(key, value)) throw new TypeError(`Invalid setting value for ${key}`)
    this.store.set(key, value)
    if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) {
      this.activeTranscriptionModelRevision += 1
    }
    void value
  }

  public getActiveTranscriptionModelSelection(): ActiveTranscriptionModelSelection {
    return {
      modelId: this.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL),
      revision: this.activeTranscriptionModelRevision
    }
  }

  /**
   * Replaces an observed model selection only when no intervening write occurred. The revision
   * intentionally advances for same-value writes so an explicit re-selection cannot be mistaken
   * for unchanged state during an asynchronous uninstall.
   */
  public compareAndSetActiveTranscriptionModel(
    expected: ActiveTranscriptionModelSelection,
    modelId: string
  ): ActiveTranscriptionModelSelection | null {
    const current = this.getActiveTranscriptionModelSelection()
    if (current.modelId !== expected.modelId || current.revision !== expected.revision) return null
    this.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, modelId)
    return this.getActiveTranscriptionModelSelection()
  }

  public isSettingValue<K extends keyof Settings>(key: K, value: unknown): value is Settings[K] {
    if (key === SettingsKeys.VISUALIZER_STYLE) return isVisualizerStyleId(value)
    if (key === SettingsKeys.VISUALIZER_PALETTE) return isVisualizerPaletteId(value)
    if (key === SettingsKeys.OVERLAY_RECORDING_LAYOUT) return isOverlayRecordingLayout(value)
    if (key === SettingsKeys.PROMPTS) {
      return (
        Array.isArray(value) &&
        value.length <= MAX_PROMPT_COUNT &&
        value.every(isPrompt) &&
        new Set(value.map((p) => p.id)).size === value.length
      )
    }
    if ((BOOLEAN_SETTING_KEYS as readonly string[]).includes(key)) return typeof value === 'boolean'
    if (
      key === SettingsKeys.USER_SELECTED_PROMPT_ID ||
      key === SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID
    ) {
      return isNullableBoundedIdentifier(value)
    }
    if (key === SettingsKeys.THEME)
      return value === 'light' || value === 'dark' || value === 'system'
    if (key === SettingsKeys.ACTIVE_AI_PROVIDER) return value === 'openai'
    if (key === SettingsKeys.API_KEY_STATUS) return isApiKeyStatusRecord(value)
    if (key === SettingsKeys.ONBOARDING_SEMANTIC_STATE) return isOnboardingSemanticState(value)
    if (key === SettingsKeys.OPENAI_KEY_HINT) {
      return isBoundedString(value, MAX_OPENAI_KEY_HINT_LENGTH)
    }
    if (
      key === SettingsKeys.HOTKEY ||
      key === SettingsKeys.HOTKEY_START ||
      key === SettingsKeys.HOTKEY_STOP_INSERT ||
      key === SettingsKeys.HOTKEY_STOP_EDIT ||
      key === SettingsKeys.HOTKEY_CANCEL
    ) {
      return isValidHotkeyAccelerator(value)
    }
    return isBoundedString(value, 1_024) && value.length > 0
  }

  /**
   * Get all settings
   * @returns All settings as an object
   */
  getAllSettings(): Settings {
    if (!this.store) {
      console.warn('SettingsService: Store not initialized, returning defaults')
      return { ...DEFAULT_SETTINGS }
    }
    return { ...DEFAULT_SETTINGS, ...this.store.store }
  }

  /** The one full four-action persistence operation used by HotkeyService. */
  public getShortcutValues(): ShortcutValues {
    const start = this.getSetting(SettingsKeys.HOTKEY_START)
    return {
      start,
      // Start and Stop & Insert are one toggle, so Start is the single source.
      // A pair that diverged under the older two-row editor converges here
      // instead of surfacing a key that starts but never finishes a recording.
      stopInsert: start,
      stopReview: this.getSetting(SettingsKeys.HOTKEY_STOP_EDIT),
      cancel: this.getSetting(SettingsKeys.HOTKEY_CANCEL)
    }
  }

  /**
   * electron-store has no transaction primitive. Restore every action if any
   * write fails so callers can keep their previous authoritative snapshot.
   */
  public saveShortcutValues(values: ShortcutValues): void {
    const previous = this.getShortcutValues()
    const entries: ReadonlyArray<readonly [keyof Settings, string]> = [
      [SettingsKeys.HOTKEY_START, values.start],
      [SettingsKeys.HOTKEY_STOP_INSERT, values.stopInsert],
      [SettingsKeys.HOTKEY_STOP_EDIT, values.stopReview],
      [SettingsKeys.HOTKEY_CANCEL, values.cancel]
    ]
    try {
      for (const [key, value] of entries) this.store.set(key, value)
    } catch {
      const rollback: ReadonlyArray<readonly [keyof Settings, string]> = [
        [SettingsKeys.HOTKEY_START, previous.start],
        [SettingsKeys.HOTKEY_STOP_INSERT, previous.stopInsert],
        [SettingsKeys.HOTKEY_STOP_EDIT, previous.stopReview],
        [SettingsKeys.HOTKEY_CANCEL, previous.cancel]
      ]
      try {
        for (const [key, value] of rollback) this.store.set(key, value)
      } catch {
        // The hotkey boundary returns a finite error. A later launch reloads
        // the last durable backing-store state if storage is unavailable.
      }
      throw new Error('Unable to save shortcuts')
    }
  }

  /**
   * Save an API key securely
   * @param key The API key identifier
   * @param value The API key value
   */
  async saveApiKey(key: ApiKeyName, value: string): Promise<void> {
    await this.secureStorage.saveSecret(key, value)
    // Every save path (Settings add/replace, onboarding) funnels through here, so the
    // display hint is captured once, from the exact value that was just verified and stored.
    this.updateApiKeyStatusForSecret(key, 'configured', value)
  }

  /**
   * Get an API key
   * @param key The API key identifier
   * @returns The API key value or null if not found
   */
  async getApiKey(key: ApiKeyName): Promise<string | null> {
    const secret = await this.secureStorage.getSecret(key)
    this.updateApiKeyStatusForSecret(key, secret ? 'configured' : 'not-configured')
    return secret
  }

  /**
   * Delete an API key
   * @param key The API key identifier
   * @returns true if deleted, false if not found
   */
  async deleteApiKey(key: ApiKeyName): Promise<boolean> {
    const deleted = await this.secureStorage.deleteSecret(key)
    this.updateApiKeyStatusForSecret(key, 'not-configured')
    return deleted
  }

  /** Returns the stored non-secret credential status without querying secure storage. */
  getApiKeyStatus(providerType: AiProviderType): ProviderKeyStatus {
    return this.getSetting(SettingsKeys.API_KEY_STATUS)[providerType]
  }

  /** Non-secret display hint for the stored OpenAI key, or null when none is recorded. */
  getOpenAiKeyHint(): string | null {
    const hint = this.getSetting(SettingsKeys.OPENAI_KEY_HINT)
    return hint.length > 0 ? hint : null
  }

  /**
   * Updates the persisted credential status and, for OpenAI, keeps the non-secret display hint in
   * sync with it. The hint is only ever set here, from the freshly verified key handed in by
   * `saveApiKey`; every other transition away from `configured` clears it so a stale hint can
   * never survive a delete or a lookup that finds nothing.
   */
  private updateApiKeyStatusForSecret(
    key: ApiKeyName,
    status: Exclude<ProviderKeyStatus, 'unknown'>,
    secretValue?: string
  ): void {
    if (key !== API_KEY_NAMES.openai || !this.store) return
    this.store.set(SettingsKeys.API_KEY_STATUS, { openai: status })
    if (status === 'configured') {
      if (secretValue !== undefined) {
        this.store.set(SettingsKeys.OPENAI_KEY_HINT, buildOpenAiKeyHint(secretValue))
      }
    } else {
      this.store.set(SettingsKeys.OPENAI_KEY_HINT, '')
    }
  }

  /**
   * Reset all settings to defaults
   */
  resetToDefaults(): void {
    if (!this.store) {
      console.warn('SettingsService: Store not initialized, cannot reset')
      return
    }
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      this.store.set(key as keyof Settings, value)
    }
    this.activeTranscriptionModelRevision += 1
    console.log('SettingsService: Reset all settings to defaults')
  }

  /**
   * Get all user-defined prompts, ensuring all defaults exist and 'general' is always clean.
   */
  getPrompts(): Prompt[] {
    if (!this.store) {
      console.warn(
        'SettingsService: Store not initialized in getPrompts, returning default prompts array.'
      )
      return DEFAULT_SETTINGS[SettingsKeys.PROMPTS].map((p) => ({ ...p }))
    }
    let storedPrompts = this.getSetting(SettingsKeys.PROMPTS) || []
    // Migration: Remove any 'general' prompt from stored prompts
    const filteredPrompts = storedPrompts.filter((p) => p.id !== 'general')
    if (filteredPrompts.length !== storedPrompts.length) {
      this.setSetting(SettingsKeys.PROMPTS, filteredPrompts)
      storedPrompts = filteredPrompts
    }
    const defaultPrompts = DEFAULT_SETTINGS[SettingsKeys.PROMPTS]
    const updatedPrompts = [...storedPrompts]
    let changesMade = false
    for (const defaultPrompt of defaultPrompts) {
      const exists = updatedPrompts.some((p) => p.id === defaultPrompt.id)
      if (!exists) {
        updatedPrompts.push({ ...defaultPrompt })
        changesMade = true
        console.log(`SettingsService: Added missing default prompt: ${defaultPrompt.id}`)
      }
    }
    if (changesMade) {
      this.setSetting(SettingsKeys.PROMPTS, updatedPrompts)
    }
    return updatedPrompts
  }

  /**
   * Update a single prompt by id (replace or add)
   * @param prompt The prompt to update
   */
  updatePrompt(prompt: Prompt): void {
    if (!isPrompt(prompt) || prompt.id === 'general') {
      throw new TypeError('Prompt must have a non-empty, non-reserved id and valid fields')
    }
    const prompts = this.getPrompts()
    const idx = prompts.findIndex((p) => p.id === prompt.id)
    if (idx >= 0) {
      prompts[idx] = prompt
    } else {
      prompts.push(prompt)
    }
    this.setSetting(SettingsKeys.PROMPTS, prompts)
  }

  /**
   * Returns the first prompt for a given app bundleId (with applyAutomatically), or the General prompt.
   */
  getPromptForApp(bundleId: string): Prompt | undefined {
    const prompts = this.getPrompts()
    return prompts.find(
      (p) =>
        Array.isArray(p.appBundleIds) && p.appBundleIds.includes(bundleId) && p.applyAutomatically
    )
  }

  /**
   * Delete a prompt by id. Prevents deleting 'general'.
   * @param id The prompt id to delete
   * @returns true if deleted, false otherwise
   */
  public deletePrompt(id: string): boolean {
    if (!this.store) {
      console.warn('SettingsService: Store not initialized in deletePrompt.')
      return false
    }
    const currentPrompts = this.getPrompts()
    const initialLength = currentPrompts.length
    const filteredPrompts = currentPrompts.filter((p) => p.id !== id)
    if (filteredPrompts.length < initialLength) {
      this.setSetting(SettingsKeys.PROMPTS, filteredPrompts)
      console.log('SettingsService: Deleted prompt')
      return true
    } else {
      console.warn('SettingsService: Requested prompt was not found for deletion')
      return false
    }
  }

  /**
   * Reset prompts to defaults, removing all user-created prompts
   */
  public resetPromptsToDefaults(): void {
    if (!this.store) {
      console.warn('SettingsService: Store not initialized in resetPromptsToDefaults.')
      return
    }
    const defaultPrompts = DEFAULT_PROMPTS.map((p) => ({ ...p }))
    this.setSetting(SettingsKeys.PROMPTS, defaultPrompts)
    console.log('SettingsService: Reset all prompts to defaults')
  }
}
