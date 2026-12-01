import path from 'node:path'

import {
  Menu,
  Tray,
  app,
  nativeImage,
  type MenuItemConstructorOptions,
  type Rectangle
} from 'electron'

import { PRODUCT_NAME, TRANSFORMS_LABEL } from '../../common/product'
import {
  MENU_BAR_COPY_LAST_TRANSCRIPT_LABEL,
  MENU_BAR_START_LABEL,
  MENU_BAR_TRY_LABEL
} from '../../common/recordingActionCopy'

import type { HotkeyService } from './HotkeyService'
import type { WindowManager } from './WindowManager'

export interface TraySemanticPort {
  hasCompletedFirstDictation(): boolean
  getStartDisplayLabel(): string
}

export interface TrayCompletionCueRequest {
  anchorBounds: Rectangle
  message: string
  durationMilliseconds: number
}

export interface TrayServiceOptions {
  semantics?: TraySemanticPort
  showCompletionCue?: (request: TrayCompletionCueRequest) => void | Promise<void>
  /**
   * Copies the most recent dictation's text to the clipboard from the main process. Resolves true
   * when something was copied; does nothing when history is empty. The menu item is omitted when
   * this is not supplied.
   */
  copyLastTranscript?: () => Promise<boolean>
}

/** Owns the macOS menu-bar icon, its semantic menu, and its bounded completion-cue seam. */
export class TrayService {
  private tray: Tray | null = null
  private iconReady = false
  private completionCueShown = false
  private readonly semantics: TraySemanticPort

  public constructor(
    private readonly windowManager: WindowManager,
    private readonly hotkeyService: HotkeyService,
    private readonly options: TrayServiceOptions = {}
  ) {
    this.semantics = options.semantics ?? {
      hasCompletedFirstDictation: () => false,
      getStartDisplayLabel: () => this.readStartDisplayLabel()
    }
  }

  /** Initializes the menu-bar icon and its current semantic menu. */
  public init(): void {
    try {
      // Packaged and development launches resolve the same product-owned tray resource.
      const iconPath = app.isPackaged
        ? path.join(process.resourcesPath, 'menu-bar-icon.png')
        : path.join(app.getAppPath(), 'resources', 'menu-bar-icon.png')

      const icon = nativeImage.createFromPath(iconPath)
      if (icon.isEmpty()) throw new Error('The menu-bar icon resource could not be loaded.')
      icon.setTemplateImage(true)

      this.tray = new Tray(icon.resize({ width: 16, height: 16 }))
      this.iconReady = true
      this.tray.setToolTip(PRODUCT_NAME)
      this.refreshMenu()
    } catch (error) {
      console.error('TrayService: Failed to initialize')
      throw error
    }
  }

  /** Rebuilds the menu from current semantic state without recreating the native icon. */
  public refreshMenu(): void {
    if (!this.tray) return
    this.tray.setContextMenu(Menu.buildFromTemplate(this.buildMenuTemplate()))
  }

  /**
   * Requests the one-time post-onboarding cue through a narrow coordinator-owned presentation seam.
   * The callback may create a native or trusted WindowManager-owned popover; this service never
   * creates a renderer or exposes IPC.
   */
  public async showCompletionCueOnce(): Promise<boolean> {
    if (this.completionCueShown || !this.tray || !this.options.showCompletionCue) return false
    try {
      await this.options.showCompletionCue({
        anchorBounds: this.tray.getBounds(),
        message: `${this.getStartDisplayLabel()} anywhere`,
        durationMilliseconds: 4_000
      })
      this.completionCueShown = true
      return true
    } catch {
      return false
    }
  }

  /** Cleans up native menu-bar resources. */
  public dispose(): void {
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
      this.iconReady = false
    }
  }

  /** Returns the menu-bar icon bounds for trusted main-process positioning. */
  public getTrayBounds(): Rectangle | null {
    return this.tray?.getBounds() ?? null
  }

  /** Used only by main-controlled packaged startup evidence. */
  public hasNonEmptyIcon(): boolean {
    return this.tray !== null && this.iconReady
  }

  private buildMenuTemplate(): MenuItemConstructorOptions[] {
    const startAction = this.hasCompletedFirstDictation()
      ? MENU_BAR_START_LABEL
      : MENU_BAR_TRY_LABEL
    const template: MenuItemConstructorOptions[] = [
      {
        label: `${startAction} — ${this.getStartDisplayLabel()}`,
        click: async (): Promise<void> => {
          await this.hotkeyService.startRecordingFromTray()
        }
      }
    ]
    const copyLastTranscript = this.options.copyLastTranscript
    if (copyLastTranscript) {
      template.push({
        label: MENU_BAR_COPY_LAST_TRANSCRIPT_LABEL,
        click: async (): Promise<void> => {
          try {
            await copyLastTranscript()
          } catch {
            // A menu click has no caller to report to; never surface transcript or clipboard data.
            console.error('TrayService: Copy Last Transcript failed')
          }
        }
      })
    }
    template.push({ type: 'separator' })
    template.push(
      {
        label: 'History',
        click: (): void => this.showFullAppWindow('/')
      },
      {
        label: TRANSFORMS_LABEL,
        click: (): void => this.showFullAppWindow('/prompts')
      },
      {
        label: 'Settings',
        click: (): void => this.showFullAppWindow('/settings')
      },
      { type: 'separator' },
      { label: `Quit ${PRODUCT_NAME}`, click: (): void => app.quit() }
    )
    return template
  }

  private showFullAppWindow(route: string): void {
    const window = this.windowManager.createFullAppWindow(route)
    window.show()
  }

  private hasCompletedFirstDictation(): boolean {
    try {
      return this.semantics.hasCompletedFirstDictation()
    } catch {
      return false
    }
  }

  private getStartDisplayLabel(): string {
    try {
      return this.semantics.getStartDisplayLabel().trim() || '⌥ Space'
    } catch {
      return '⌥ Space'
    }
  }

  private readStartDisplayLabel(): string {
    const start = this.hotkeyService
      .getOnboardingHotkeyProbe()
      .bindings.find((binding) => binding.action === 'start')
    return start?.displayLabel ?? '⌥ Space'
  }
}
