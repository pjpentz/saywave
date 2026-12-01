import { ipcMain, type WebContents } from 'electron'

import { IpcChannels } from '../../../common/ipcEvents'
import {
  isShortcutAction,
  type ShortcutMutationResult,
  type ShortcutSnapshot,
  type ShortcutSuspensionResult
} from '../../../common/types/shortcuts'
import type { HotkeyService } from '../../services/HotkeyService'
import type { WindowManager } from '../../services/WindowManager'

interface CaptureWindowWatch {
  sender: WebContents
  token: number
  listener: () => void
}

/** Full-app-only shortcut mutation surface. Native registration remains main-owned. */
export class SettingsShortcutIpcHandlers {
  private disposeProbeListener: (() => void) | undefined
  private captureWatch: CaptureWindowWatch | undefined

  public constructor(
    private readonly hotkeyService: HotkeyService,
    private readonly windowManager: WindowManager
  ) {}

  public register(): void {
    this.disposeProbeListener = this.hotkeyService.onHotkeyProbeChanged((snapshot) =>
      this.publish(snapshot)
    )
    // Read-only, and the overlay needs it: the recording pill labels its stop,
    // insert, and cancel controls with the live bindings. Every mutation below
    // stays full-app only.
    ipcMain.handle(IpcChannels.GET_SETTINGS_SHORTCUTS, (event): ShortcutSnapshot => {
      this.windowManager.assertTrustedFullAppOrOverlayRenderer(event)
      return this.hotkeyService.getShortcutSnapshot()
    })
    ipcMain.handle(
      IpcChannels.UPDATE_SETTINGS_SHORTCUT,
      (event, action: unknown, accelerator: unknown): ShortcutMutationResult => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        if (
          !isShortcutAction(action) ||
          typeof accelerator !== 'string' ||
          accelerator.length > 80
        ) {
          return {
            status: 'error',
            code: 'INVALID_ACCELERATOR',
            message: 'Choose a supported shortcut.',
            snapshot: this.hotkeyService.getShortcutSnapshot()
          }
        }
        return this.hotkeyService.updateShortcut(action, accelerator)
      }
    )
    ipcMain.handle(IpcChannels.RESET_SETTINGS_SHORTCUTS, (event): ShortcutMutationResult => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      return this.hotkeyService.resetShortcuts()
    })
    ipcMain.handle(IpcChannels.SUSPEND_SHORTCUTS_FOR_CAPTURE, (event): ShortcutSuspensionResult => {
      this.windowManager.assertTrustedFullAppRenderer(event)
      const result = this.hotkeyService.suspendShortcutsForCapture()
      if (result.status === 'suspended') this.watchCaptureWindow(event.sender, result.token)
      return result
    })
    ipcMain.handle(
      IpcChannels.RESUME_SHORTCUTS_AFTER_CAPTURE,
      (event, token: unknown): ShortcutSnapshot => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        if (typeof token !== 'number' || !Number.isSafeInteger(token)) {
          return this.hotkeyService.getShortcutSnapshot()
        }
        this.clearCaptureWindowWatch()
        return this.hotkeyService.resumeShortcutsAfterCapture(token)
      }
    )
  }

  public dispose(): void {
    this.disposeProbeListener?.()
    this.disposeProbeListener = undefined
    this.clearCaptureWindowWatch()
    ipcMain.removeHandler(IpcChannels.GET_SETTINGS_SHORTCUTS)
    ipcMain.removeHandler(IpcChannels.UPDATE_SETTINGS_SHORTCUT)
    ipcMain.removeHandler(IpcChannels.RESET_SETTINGS_SHORTCUTS)
    ipcMain.removeHandler(IpcChannels.SUSPEND_SHORTCUTS_FOR_CAPTURE)
    ipcMain.removeHandler(IpcChannels.RESUME_SHORTCUTS_AFTER_CAPTURE)
  }

  /**
   * A closed or crashed capture window can never send its resume, so main
   * resumes on its behalf. Replacing rather than adding keeps a single listener
   * across repeated captures; the service's token guard makes a late one inert.
   */
  private watchCaptureWindow(sender: WebContents, token: number): void {
    this.clearCaptureWindowWatch()
    const listener = (): void => {
      this.captureWatch = undefined
      this.hotkeyService.resumeShortcutsAfterCapture(token)
    }
    sender.once('destroyed', listener)
    this.captureWatch = { sender, token, listener }
  }

  private clearCaptureWindowWatch(): void {
    const watch = this.captureWatch
    this.captureWatch = undefined
    if (!watch || watch.sender.isDestroyed()) return
    watch.sender.removeListener('destroyed', watch.listener)
  }

  /**
   * Both readers get the broadcast. Without the overlay the pill would keep
   * labelling its controls with whatever it read at launch, so a rebind would
   * leave the tooltips describing a binding that no longer exists.
   */
  private publish(snapshot: ShortcutSnapshot): void {
    const targets = [this.windowManager.getFullAppWindow(), this.windowManager.getOverlayWindow()]
    for (const target of targets) {
      if (target && !target.isDestroyed()) {
        target.webContents.send(IpcChannels.SETTINGS_SHORTCUTS_CHANGED, snapshot)
      }
    }
  }
}
