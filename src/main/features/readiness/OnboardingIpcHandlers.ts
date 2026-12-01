import { ipcMain } from 'electron'

import { IpcChannels } from '../../../common/ipcEvents'
import {
  isOnboardingPermissionKind,
  isOnboardingProviderChoice,
  isOnboardingTryMode,
  type OnboardingLiveProbeSnapshot
} from '../../../common/types/onboarding'
import type { HotkeyService } from '../../services/HotkeyService'
import type { WindowManager } from '../../services/WindowManager'
import type { PermissionService } from './PermissionService'
import type { OnboardingService } from './OnboardingService'
import type { OnboardingTryCoordinator } from '../transcription/OnboardingTryCoordinator'

export interface OnboardingNativeActions {
  openSettings(): void
  copyText(text: string): void
}

export class OnboardingIpcHandlers {
  private readonly handleChanged = (snapshot: OnboardingLiveProbeSnapshot): void => {
    const onboarding = this.windowManager.getOnboardingWindow()
    if (onboarding && !onboarding.isDestroyed()) {
      onboarding.webContents.send(IpcChannels.ONBOARDING_SNAPSHOT_CHANGED, snapshot)
    }
    const fullApp = this.windowManager.getFullAppWindow()
    if (fullApp && !fullApp.isDestroyed()) {
      fullApp.webContents.send(IpcChannels.ONBOARDING_SNAPSHOT_CHANGED, snapshot)
    }
  }

  public constructor(
    private readonly onboardingService: OnboardingService,
    private readonly permissionService: PermissionService,
    private readonly hotkeyService: HotkeyService,
    private readonly windowManager: WindowManager,
    private readonly tryCoordinator: OnboardingTryCoordinator,
    private readonly nativeActions: OnboardingNativeActions,
    private readonly showCompletionCue?: () => Promise<boolean>
  ) {}

  public register(): void {
    this.onboardingService.on('changed', this.handleChanged)
    ipcMain.handle(IpcChannels.GET_ONBOARDING_SNAPSHOT, async (event) => {
      this.windowManager.assertTrustedOnboardingOrFullAppRenderer(event)
      return await this.onboardingService.getSnapshot()
    })
    ipcMain.handle(IpcChannels.CHOOSE_ONBOARDING_PROVIDER, async (event, choice: unknown) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      if (!isOnboardingProviderChoice(choice) || choice === 'unset') {
        throw new TypeError('Invalid onboarding provider')
      }
      return await this.onboardingService.chooseProvider(choice)
    })
    ipcMain.handle(
      IpcChannels.OPEN_ONBOARDING_PERMISSION_SETTINGS,
      async (event, kind: unknown) => {
        this.windowManager.assertTrustedOnboardingRenderer(event)
        if (!isOnboardingPermissionKind(kind)) {
          return { status: 'error' as const, code: 'INVALID_PERMISSION' }
        }
        return await this.permissionService.openSystemSettings(kind)
      }
    )
    ipcMain.handle(IpcChannels.OPEN_PERMISSION_RECOVERY_SETTINGS, async (event, kind: unknown) => {
      this.windowManager.assertTrustedFullAppOrEditorRenderer(event)
      if (!isOnboardingPermissionKind(kind)) {
        return {
          status: 'error' as const,
          code: 'OPEN_SETTINGS_FAILED' as const,
          message: 'That permission is unavailable.'
        }
      }
      return await this.permissionService.openSystemSettings(kind)
    })
    ipcMain.handle(IpcChannels.RELAUNCH_FOR_ACCESSIBILITY, async (event) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      return await this.permissionService.relaunchForAccessibility()
    })
    ipcMain.handle(IpcChannels.RELAUNCH_SETTINGS_FOR_ACCESSIBILITY, async (event) => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return await this.permissionService.relaunchForAccessibility()
    })
    ipcMain.handle(IpcChannels.REBIND_ONBOARDING_START_HOTKEY, (event, accelerator: unknown) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      if (typeof accelerator !== 'string' || accelerator.length > 80) {
        return this.hotkeyService.rebindOnboardingStartHotkey('')
      }
      return this.hotkeyService.rebindOnboardingStartHotkey(accelerator)
    })
    ipcMain.handle(IpcChannels.ARM_ONBOARDING_TRY, async (event, mode: unknown) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      if (!isOnboardingTryMode(mode)) {
        return {
          status: 'error' as const,
          code: 'BACKEND_NOT_READY' as const,
          message: 'That Try mode is unavailable.'
        }
      }
      return await this.tryCoordinator.arm(mode)
    })
    ipcMain.handle(IpcChannels.DISARM_ONBOARDING_TRY, async (event) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      return await this.tryCoordinator.disarm()
    })
    ipcMain.handle(IpcChannels.RETRY_ONBOARDING_TRY, async (event) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      return await this.tryCoordinator.retry()
    })
    ipcMain.handle(IpcChannels.OPEN_ONBOARDING_SETTINGS, (event) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      try {
        this.nativeActions.openSettings()
        return { status: 'success' as const }
      } catch {
        return { status: 'error' as const, code: 'SETTINGS_OPEN_FAILED' }
      }
    })
    ipcMain.handle(IpcChannels.COPY_ONBOARDING_TEXT, (event, text: unknown) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      if (typeof text !== 'string' || text.length === 0 || text.length > 100_000) {
        return { status: 'error' as const, code: 'INVALID_COPY_TEXT' }
      }
      try {
        this.nativeActions.copyText(text)
        return { status: 'success' as const }
      } catch {
        return { status: 'error' as const, code: 'COPY_FAILED' }
      }
    })
    ipcMain.handle(IpcChannels.COMPLETE_ONBOARDING, async (event) => {
      this.windowManager.assertTrustedOnboardingRenderer(event)
      await this.tryCoordinator.done()
      const result = await this.onboardingService.complete()
      if (result.status === 'success') {
        if (result.showMenuBarHint && (await this.showCompletionCue?.())) {
          this.onboardingService.markMenuBarHintShown()
        }
        this.windowManager.closeOnboardingWindow()
      }
      return result
    })
    ipcMain.handle(IpcChannels.GET_REVIEW_INSERT_OFFER, (event) => {
      this.windowManager.assertTrustedEditorRenderer(event)
      return { show: this.onboardingService.shouldShowReviewInsertOffer() }
    })
    ipcMain.handle(IpcChannels.DISMISS_REVIEW_INSERT_OFFER, (event) => {
      this.windowManager.assertTrustedEditorRenderer(event)
      try {
        this.onboardingService.dismissReviewInsertOffer()
        return { status: 'success' as const }
      } catch {
        return { status: 'error' as const }
      }
    })
  }

  public dispose(): void {
    this.onboardingService.off('changed', this.handleChanged)
    ipcMain.removeHandler(IpcChannels.GET_ONBOARDING_SNAPSHOT)
    ipcMain.removeHandler(IpcChannels.CHOOSE_ONBOARDING_PROVIDER)
    ipcMain.removeHandler(IpcChannels.OPEN_ONBOARDING_PERMISSION_SETTINGS)
    ipcMain.removeHandler(IpcChannels.OPEN_PERMISSION_RECOVERY_SETTINGS)
    ipcMain.removeHandler(IpcChannels.RELAUNCH_FOR_ACCESSIBILITY)
    ipcMain.removeHandler(IpcChannels.RELAUNCH_SETTINGS_FOR_ACCESSIBILITY)
    ipcMain.removeHandler(IpcChannels.REBIND_ONBOARDING_START_HOTKEY)
    ipcMain.removeHandler(IpcChannels.ARM_ONBOARDING_TRY)
    ipcMain.removeHandler(IpcChannels.DISARM_ONBOARDING_TRY)
    ipcMain.removeHandler(IpcChannels.RETRY_ONBOARDING_TRY)
    ipcMain.removeHandler(IpcChannels.OPEN_ONBOARDING_SETTINGS)
    ipcMain.removeHandler(IpcChannels.COPY_ONBOARDING_TEXT)
    ipcMain.removeHandler(IpcChannels.COMPLETE_ONBOARDING)
    ipcMain.removeHandler(IpcChannels.GET_REVIEW_INSERT_OFFER)
    ipcMain.removeHandler(IpcChannels.DISMISS_REVIEW_INSERT_OFFER)
  }
}
