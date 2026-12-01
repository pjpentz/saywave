import { ipcMain, nativeTheme } from 'electron'
import { IpcChannels, SettingsKeys } from '../../../common/ipcEvents'
import { SettingsService } from './SettingsService'
import type { Settings } from './Settings'
import { requireTrustedRenderer, type IpcSenderAuthorizer } from '../../services/RendererSecurity'
import {
  isBoundedIdentifier,
  isNullableBoundedIdentifier,
  isPromptPayload
} from '../../../common/rendererPayloadValidation'
import { SafeLogger } from '../../services/SafeLogger'

const logger = new SafeLogger('Settings')

const protectedNarrowMutationKeys = new Set<keyof Settings>([
  SettingsKeys.HOTKEY,
  SettingsKeys.HOTKEY_START,
  SettingsKeys.HOTKEY_STOP_INSERT,
  SettingsKeys.HOTKEY_STOP_EDIT,
  SettingsKeys.HOTKEY_CANCEL,
  SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL,
  // Main derives the key hint from the validated key itself; a renderer write could
  // only spoof what the Settings UI displays as the stored credential.
  SettingsKeys.OPENAI_KEY_HINT
])

/**
 * Handles IPC communication for settings operations
 */
export class SettingsIpcHandlers {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly senderAuthorizer: IpcSenderAuthorizer
  ) {}

  /**
   * Register all settings-related IPC handlers
   */
  public register(): void {
    ipcMain.handle(IpcChannels.GET_SETTING, async (event, key: unknown) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        if (!this.settingsService.isSettingKey(key) || key === SettingsKeys.API_KEY_STATUS) {
          return {
            status: 'error',
            code: 'INVALID_SETTING_KEY',
            message: 'The requested setting is not supported'
          }
        }
        // Reduce log noise for frequently accessed settings
        if (
          ![
            'markdownLivePreview',
            'hotkeyStart',
            'hotkeyStopEdit',
            'hotkeyCancel',
            'playSounds'
          ].includes(key)
        ) {
          logger.info('read-requested')
        }
        const value = this.settingsService.getSetting(key)
        return { status: 'success', data: value }
      } catch {
        console.error('Main: Setting read failed')
        return {
          status: 'error',
          code: 'SETTING_FETCH_FAILED',
          message: 'Failed to get setting',
          errorDetails: undefined
        }
      }
    })

    ipcMain.handle(IpcChannels.SET_SETTING, async (event, key: unknown, value: unknown) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        if (
          !this.settingsService.isSettingKey(key) ||
          key === SettingsKeys.API_KEY_STATUS ||
          protectedNarrowMutationKeys.has(key)
        ) {
          return {
            status: 'error',
            code: 'INVALID_SETTING_KEY',
            message: 'The requested setting is not supported'
          }
        }
        if (!this.settingsService.isSettingValue(key, value)) {
          return {
            status: 'error',
            code: 'INVALID_SETTING_VALUE',
            message: 'The setting value is not supported'
          }
        }
        logger.info('update-requested')
        this.settingsService.setSetting(key, value as Settings[typeof key])
        return { status: 'success' }
      } catch {
        console.error('Main: Setting update failed')
        return {
          status: 'error',
          code: 'SETTING_UPDATE_FAILED',
          message: 'Failed to update setting',
          errorDetails: undefined
        }
      }
    })

    // Prompts: get all
    ipcMain.handle(IpcChannels.GET_PROMPTS, async (event) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        const prompts = this.settingsService.getPrompts()
        return { status: 'success', data: prompts }
      } catch {
        return {
          status: 'error',
          code: 'PROMPTS_FETCH_FAILED',
          message: 'Failed to get prompts',
          errorDetails: undefined
        }
      }
    })

    // Prompts: save/update
    ipcMain.handle(IpcChannels.SAVE_PROMPT, async (event, prompt) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      if (!isPromptPayload(prompt)) {
        return {
          status: 'error',
          code: 'INVALID_PROMPT',
          message: 'The prompt is not valid'
        }
      }
      try {
        this.settingsService.updatePrompt(prompt)
        return { status: 'success' }
      } catch {
        return {
          status: 'error',
          code: 'PROMPT_SAVE_FAILED',
          message: 'Failed to save prompt',
          errorDetails: undefined
        }
      }
    })

    // Prompts: toggle applyAutomatically
    ipcMain.handle(IpcChannels.TOGGLE_PROMPT_AUTO, async (event, id: string, on: boolean) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      if (!isBoundedIdentifier(id) || typeof on !== 'boolean') {
        return { status: 'error', code: 'INVALID_PROMPT', message: 'The prompt is not valid' }
      }
      try {
        const prompts = this.settingsService.getPrompts()
        const idx = prompts.findIndex((p) => p.id === id)
        if (idx >= 0) {
          prompts[idx].applyAutomatically = on
          this.settingsService.setSetting(SettingsKeys.PROMPTS, prompts)
          return { status: 'success' }
        } else {
          return {
            status: 'error',
            code: 'PROMPT_NOT_FOUND',
            message: 'Prompt not found'
          }
        }
      } catch {
        return {
          status: 'error',
          code: 'PROMPT_TOGGLE_FAILED',
          message: 'Failed to toggle prompt',
          errorDetails: undefined
        }
      }
    })

    // Prompts: delete prompt
    ipcMain.handle(IpcChannels.DELETE_PROMPT, async (event, id: string) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      if (!isBoundedIdentifier(id)) {
        return { status: 'error', code: 'INVALID_PROMPT_ID', message: 'Invalid prompt ID' }
      }
      try {
        const deleted = this.settingsService.deletePrompt(id)
        if (deleted) {
          return { status: 'success', data: null }
        } else {
          const isGeneral = id === 'general'
          const message = isGeneral ? "Cannot delete the 'general' prompt." : 'Prompt not found.'
          const code = isGeneral ? 'DELETE_GENERAL_PROMPT_DENIED' : 'PROMPT_NOT_FOUND'
          return { status: 'error', code, message }
        }
      } catch {
        console.error('Main: Prompt deletion failed')
        return {
          status: 'error',
          code: 'PROMPT_DELETE_FAILED',
          message: 'Failed to delete prompt',
          errorDetails: undefined
        }
      }
    })

    // Prompts: reset to defaults
    ipcMain.handle(IpcChannels.RESET_PROMPTS_TO_DEFAULTS, async (event) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        this.settingsService.resetPromptsToDefaults()
        return { status: 'success' }
      } catch {
        console.error('Main: Prompt reset failed')
        return {
          status: 'error',
          code: 'PROMPTS_RESET_FAILED',
          message: 'Failed to reset prompts to defaults',
          errorDetails: undefined
        }
      }
    })

    // Theme preference handler
    ipcMain.handle(IpcChannels.SET_THEME_PREFERENCE, async (event, theme: unknown) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        if (theme !== 'light' && theme !== 'dark' && theme !== 'system') {
          return {
            status: 'error',
            code: 'INVALID_THEME',
            message: 'Theme must be light, dark, or system'
          }
        }
        logger.info('theme-updated')
        nativeTheme.themeSource = theme
        this.settingsService.setSetting(SettingsKeys.THEME, theme)

        return { status: 'success' }
      } catch {
        console.error('[Main] Theme update failed')
        return {
          status: 'error',
          code: 'THEME_UPDATE_FAILED',
          message: 'Failed to update theme preference',
          errorDetails: undefined
        }
      }
    })

    // User manual prompt selection handler
    ipcMain.handle(IpcChannels.SET_USER_PROMPT_SELECTION, async (event, promptId: unknown) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        if (!isNullableBoundedIdentifier(promptId)) {
          return { status: 'error', code: 'INVALID_PROMPT_ID', message: 'Invalid prompt ID' }
        }
        logger.info('prompt-selection-updated')
        this.settingsService.setSetting(SettingsKeys.USER_SELECTED_PROMPT_ID, promptId)
        return { status: 'success' }
      } catch {
        console.error('[Main] Prompt selection update failed')
        return {
          status: 'error',
          code: 'USER_PROMPT_SELECTION_FAILED',
          message: 'Failed to update user prompt selection',
          errorDetails: undefined
        }
      }
    })

    // Active transcription prompt handler
    ipcMain.handle(
      IpcChannels.SET_ACTIVE_TRANSCRIPTION_PROMPT,
      async (event, promptId: unknown) => {
        requireTrustedRenderer(this.senderAuthorizer, event)
        try {
          if (!isNullableBoundedIdentifier(promptId)) {
            return { status: 'error', code: 'INVALID_PROMPT_ID', message: 'Invalid prompt ID' }
          }
          logger.info('active-prompt-updated')
          this.settingsService.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID, promptId)
          return { status: 'success' }
        } catch {
          console.error('[Main] Active prompt update failed')
          return {
            status: 'error',
            code: 'ACTIVE_TRANSCRIPTION_PROMPT_FAILED',
            message: 'Failed to update active transcription prompt',
            errorDetails: undefined
          }
        }
      }
    )
  }

  /**
   * Unregister all settings-related IPC handlers
   */
  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.GET_SETTING)
    ipcMain.removeHandler(IpcChannels.SET_SETTING)
    ipcMain.removeHandler(IpcChannels.GET_PROMPTS)
    ipcMain.removeHandler(IpcChannels.SAVE_PROMPT)
    ipcMain.removeHandler(IpcChannels.TOGGLE_PROMPT_AUTO)
    ipcMain.removeHandler(IpcChannels.DELETE_PROMPT)
    ipcMain.removeHandler(IpcChannels.RESET_PROMPTS_TO_DEFAULTS)
    ipcMain.removeHandler(IpcChannels.SET_THEME_PREFERENCE)
    ipcMain.removeHandler(IpcChannels.SET_USER_PROMPT_SELECTION)
    ipcMain.removeHandler(IpcChannels.SET_ACTIVE_TRANSCRIPTION_PROMPT)
  }
}
