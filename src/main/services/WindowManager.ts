import { BrowserWindow, shell, app, ipcMain, screen, nativeTheme } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { is } from '@electron-toolkit/utils'
import StoreImport from 'electron-store'

import {
  IpcChannels,
  type OverlayDisplayMetrics,
  type OverlayInteractiveStatePayload
} from '@common/ipcEvents'
import type { InsertNudgeState } from '@common/types/insertNudge'
import { isOnboardingWindowHeight, type OnboardingWindowHeight } from '@common/types/onboarding'
import type { OverlayAppView } from '@common/types/overlayMenu'
import type { EditorWindowPosition } from '@common/types/windowManager'
import {
  clampPillCenterForAllLayouts,
  getPillBoundsInOverlay,
  getWindowPositionForPillCenter,
  OVERLAY_WINDOW,
  pointIsInsideRect,
  type OverlayLayout,
  type OverlayRect
} from '@common/overlayGeometry'

import {
  isAllowedAppUrl,
  isAllowedExternalUrl,
  isSenderMainFrame,
  type IpcSenderEventLike,
  type IpcSenderAuthorizer
} from './RendererSecurity'
import type { TrayCompletionCueRequest } from './TrayService'
import { INSERT_NUDGE_SIZE, placeInsertNudge } from './insertNudgePlacement'
import { OverlayPlacementState } from './OverlayPlacementState'
import {
  OverlayCursorPollLifecycle,
  OVERLAY_WATCHDOG_INTERVAL_MS
} from './OverlayCursorPollLifecycle'
import { SafeLogger } from './SafeLogger'

const logger = new SafeLogger('WindowManager')

// Module loaders may wrap the default constructor; accept either import shape.
const Store =
  (StoreImport as typeof StoreImport & { default?: typeof StoreImport }).default || StoreImport

/**
 * Service for managing application windows
 */
export class WindowManager implements IpcSenderAuthorizer {
  public static readonly EDITOR_WINDOW_MIN = { width: 448, height: 296 }
  public static readonly ONBOARDING_WINDOW = {
    width: 400,
    introHeight: 274,
    interiorHeight: 424
  } as const

  private fullAppWindow: BrowserWindow | null = null
  private onboardingWindow: BrowserWindow | null = null
  private menuBarHintWindow: BrowserWindow | null = null
  private insertNudgeWindow: BrowserWindow | null = null
  private insertNudgeState: InsertNudgeState | null = null
  public editorOverlayWindow: BrowserWindow | null = null
  public editorWindow: BrowserWindow | null = null // Dedicated focusable editor window
  private store = new Store()
  private readonly overlayV2Placement = new OverlayPlacementState<Electron.Display>({
    readAnchor: () => this.store.get('overlayWorkAreaAnchor', null) as unknown,
    readLegacyPosition: () => this.store.get('overlayCenterPosition', null) as unknown,
    writeAnchor: (anchor) => this.store.set('overlayWorkAreaAnchor', anchor),
    clearAnchor: () => this.store.delete('overlayWorkAreaAnchor'),
    clearLegacyPosition: () => this.store.delete('overlayCenterPosition')
  })
  private overlayV2Interactive = false
  private overlayV2Layout: OverlayLayout = 'expanded'
  private readonly overlayV2Watchdog = new OverlayCursorPollLifecycle(
    () => this.runV2OverlayWatchdog(),
    undefined,
    OVERLAY_WATCHDOG_INTERVAL_MS
  )
  private readonly overlayV2CursorPoll = new OverlayCursorPollLifecycle(() =>
    this.pollV2OverlayCursor()
  )
  private readonly overlayV2IgnoreDisabled = process.env.OVERLAY_NO_IGNORE === '1'
  private overlayV2FailureHandler: ((reason: string) => void) | null = null
  private overlayV2TerminalFailureSignaled = false
  private overlayV2InteractiveChangeHandler:
    | ((state: OverlayInteractiveStatePayload) => void)
    | null = null
  private overlayV2MenuBounds: OverlayRect | null = null
  private overlayV2PillHitTestingEnabled = true
  private overlayV2PrimaryMouseButtonPressed: (() => boolean) | null = null
  private overlayV2OutsidePointerDownHandler: (() => void) | null = null
  private overlayV2NativeWindowOffsetter:
    | ((nativeHandle: Buffer, deltaX: number, deltaY: number) => boolean)
    | null = null
  private overlayV2FocusedWindowBoundsProvider: (() => OverlayRect | null) | null = null
  private overlayV2LastPrimaryMouseDown = false
  private overlayV2PointerCaptured = false
  private overlayV2DragStart: {
    cursor: Electron.Point
    windowPosition: Electron.Point
    workArea: OverlayRect
    moved: boolean
    missedPrimarySamples: number
  } | null = null
  private readonly e2eFixtureLaunch: boolean
  private readonly trustedRendererContents = new Map<number, string>()
  private readonly openExternal: (url: string) => Promise<void>
  private onboardingCloseHandler: (() => void) | null = null

  /**
   * Initializes WindowManager, registers IPC handlers and devtools shortcut
   */
  constructor({
    e2eFixtureLaunch = false,
    openExternal = (url: string): Promise<void> => shell.openExternal(url)
  }: {
    e2eFixtureLaunch?: boolean
    openExternal?: (url: string) => Promise<void>
  } = {}) {
    this.e2eFixtureLaunch = e2eFixtureLaunch
    this.openExternal = openExternal
    // ----- DevTools Shortcut (F12) -----
    app.on('browser-window-focus', (_event, window) => {
      window.webContents.on('before-input-event', (_event, input) => {
        if (
          is.dev &&
          input.key === 'F12' &&
          !input.alt &&
          !input.control &&
          !input.meta &&
          !input.shift
        ) {
          window.webContents.toggleDevTools()
        }
      })
    })

    // ----- Window Control IPC Events -----
    ipcMain.on(IpcChannels.MINIMIZE_WINDOW, (event) => {
      if (!this.isTrustedRenderer(event)) return
      const window = BrowserWindow.fromWebContents(event.sender)
      if (window && !window.isDestroyed()) {
        window.minimize()
      }
    })
    ipcMain.on(IpcChannels.MAXIMIZE_WINDOW, (event) => {
      if (!this.isTrustedRenderer(event)) return
      const window = BrowserWindow.fromWebContents(event.sender)
      if (window && !window.isDestroyed()) {
        if (window.isMaximized()) {
          window.unmaximize()
        } else {
          window.maximize()
        }
      }
    })

    ipcMain.handle(IpcChannels.OPEN_EXTERNAL_LINK, async (event, url: unknown) => {
      this.assertTrustedRenderer(event)
      if (typeof url !== 'string' || !isAllowedExternalUrl(url)) {
        return { status: 'error' as const, code: 'INVALID_EXTERNAL_URL' }
      }
      await this.openExternal(url)
      return { status: 'success' as const }
    })

    ipcMain.handle(IpcChannels.SET_ONBOARDING_WINDOW_HEIGHT, (event, height: unknown) => {
      this.assertTrustedOnboardingRenderer(event)
      if (!isOnboardingWindowHeight(height)) {
        return { status: 'error' as const, code: 'INVALID_ONBOARDING_HEIGHT' }
      }
      this.setOnboardingWindowHeight(height)
      return { status: 'success' as const }
    })
  }

  /**
   * Creates and configures the full application window
   * @returns The created BrowserWindow instance
   */
  public createFullAppWindow(
    route?: string,
    beforeLoad?: (window: BrowserWindow) => void
  ): BrowserWindow {
    if (this.fullAppWindow) {
      console.warn('WindowManager: Full app window already exists')
      // If window exists and a route is specified, navigate to it
      if (route && !this.fullAppWindow.isDestroyed()) {
        beforeLoad?.(this.fullAppWindow)
        void this.fullAppWindow.loadURL(this.getRendererUrl('index.html', { hash: route }))
      }
      return this.fullAppWindow
    }

    this.fullAppWindow = new BrowserWindow({
      width: 1024,
      height: 670,
      show: false,
      autoHideMenuBar: true,
      ...(process.platform === 'linux' ? { icon: this.getAppIconPath() } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      },
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#F5F5F5',
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 18, y: 20 }
    })

    this.fullAppWindow.on('ready-to-show', () => {
      this.fullAppWindow?.show()
    })

    this.registerRendererSurface(this.fullAppWindow, this.getRendererEntrypoint('index.html'))

    // Consumers that require exact page readiness must subscribe before this synchronous
    // navigation call, otherwise a fast packaged renderer can finish before its listener exists.
    beforeLoad?.(this.fullAppWindow)

    void this.fullAppWindow.loadURL(this.getRendererUrl('index.html', { hash: route }))

    // Handle window closed event
    this.fullAppWindow.on('closed', () => {
      this.fullAppWindow = null
    })

    return this.fullAppWindow
  }

  /**
   * Get the full app window instance
   * @returns The current full app BrowserWindow instance or null if not created
   */
  public getFullAppWindow(): BrowserWindow | null {
    return this.fullAppWindow
  }

  /** Keeps window liveness owned here rather than read off the public field. */
  public getOverlayWindow(): BrowserWindow | null {
    return this.editorOverlayWindow
  }

  /**
   * Creates the compact first-run surface outside the full application shell.
   * The renderer may request only the two contract heights; it cannot move or
   * arbitrarily resize the native window.
   */
  public createOnboardingWindow(beforeLoad?: (window: BrowserWindow) => void): BrowserWindow {
    if (this.onboardingWindow && !this.onboardingWindow.isDestroyed()) {
      this.onboardingWindow.show()
      this.onboardingWindow.focus()
      return this.onboardingWindow
    }

    this.onboardingWindow = new BrowserWindow({
      width: WindowManager.ONBOARDING_WINDOW.width,
      height: WindowManager.ONBOARDING_WINDOW.introHeight,
      show: false,
      frame: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      autoHideMenuBar: true,
      skipTaskbar: false,
      focusable: true,
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 24, y: 16 },
      ...(process.platform === 'linux' ? { icon: this.getAppIconPath() } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      },
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1C1C' : '#FFFFFF'
    })

    const onboarding = this.onboardingWindow
    this.registerRendererSurface(onboarding, this.getRendererEntrypoint('onboarding.html'))
    beforeLoad?.(onboarding)

    void onboarding.loadURL(this.getRendererUrl('onboarding.html'))

    onboarding.once('ready-to-show', () => onboarding.show())
    onboarding.once('closed', () => {
      this.onboardingWindow = null
      this.onboardingCloseHandler?.()
    })

    return onboarding
  }

  public getOnboardingWindow(): BrowserWindow | null {
    return this.onboardingWindow
  }

  public closeOnboardingWindow(): void {
    if (this.onboardingWindow && !this.onboardingWindow.isDestroyed()) {
      this.onboardingWindow.close()
    }
  }

  /** Shows the one-time, non-interactive cue anchored below the menu-bar icon. */
  public async showMenuBarCompletionCue(request: TrayCompletionCueRequest): Promise<void> {
    if (this.menuBarHintWindow && !this.menuBarHintWindow.isDestroyed()) {
      this.menuBarHintWindow.close()
    }
    const width = 264
    const height = 56
    const display = screen.getDisplayNearestPoint({
      x: request.anchorBounds.x,
      y: request.anchorBounds.y
    })
    const x = Math.min(
      Math.max(
        Math.round(request.anchorBounds.x + request.anchorBounds.width / 2 - width / 2),
        display.workArea.x
      ),
      display.workArea.x + display.workArea.width - width
    )
    const y = Math.min(
      request.anchorBounds.y + request.anchorBounds.height + 8,
      display.workArea.y + display.workArea.height - height
    )
    const hint = new BrowserWindow({
      width,
      height,
      x,
      y,
      show: false,
      frame: false,
      resizable: false,
      transparent: true,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    this.menuBarHintWindow = hint
    // The hint is presentation-only and has no preload. Keep its navigation locked down without
    // enrolling it as an authorized IPC sender.
    this.installNavigationPolicy(hint, this.getRendererEntrypoint('menu-bar-hint.html'))
    const url = this.getRendererUrl('menu-bar-hint.html', { message: request.message })

    hint.once('closed', () => {
      if (this.menuBarHintWindow === hint) this.menuBarHintWindow = null
    })
    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const finish = (result: 'ready' | 'failed'): void => {
          if (settled) return
          settled = true
          if (result === 'ready') resolve()
          else reject(new Error('Menu-bar cue failed to load'))
        }
        hint.once('ready-to-show', () => {
          hint.showInactive()
          finish('ready')
        })
        hint.once('closed', () => finish('failed'))
        hint.webContents.once('did-fail-load', () => finish('failed'))
        void hint.loadURL(url).catch(() => finish('failed'))
      })
    } catch {
      if (!hint.isDestroyed()) hint.close()
      throw new Error('Menu-bar cue failed to load')
    }
    const closeTimer = setTimeout(() => {
      if (!hint.isDestroyed()) hint.close()
    }, request.durationMilliseconds)
    hint.once('closed', () => clearTimeout(closeTimer))
  }

  /** The nudge renderer reads this on load; later changes arrive as INSERT_NUDGE_STATE events. */
  public getInsertNudgeState(): InsertNudgeState | null {
    return this.insertNudgeState
  }

  /**
   * Shows the Stop & Insert nudge on the display the person is using, without activating Saywave.
   * The window is reused between dictations so updates are immediate.
   */
  public showInsertNudge(state: InsertNudgeState): void {
    this.insertNudgeState = state
    const existing = this.insertNudgeWindow
    if (existing && !existing.isDestroyed()) {
      this.positionInsertNudge(existing, state)
      existing.webContents.send(IpcChannels.INSERT_NUDGE_STATE, state)
      if (!existing.webContents.isLoading()) existing.showInactive()
      return
    }

    const nudge = new BrowserWindow({
      width: INSERT_NUDGE_SIZE.width,
      height: INSERT_NUDGE_SIZE.height,
      show: false,
      frame: false,
      resizable: false,
      transparent: true,
      // Like the recording pill: clicks land without taking focus from the person's current app.
      focusable: false,
      acceptFirstMouse: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: false,
      ...(process.platform === 'darwin'
        ? { type: 'panel' as const, hiddenInMissionControl: true }
        : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    this.insertNudgeWindow = nudge
    this.registerRendererSurface(nudge, this.getRendererEntrypoint('insert-nudge.html'))
    nudge.setAlwaysOnTop(true, 'screen-saver')
    if (process.platform === 'darwin') {
      nudge.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }
    this.positionInsertNudge(nudge, state)
    nudge.once('ready-to-show', () => {
      if (this.insertNudgeState && !nudge.isDestroyed()) nudge.showInactive()
    })
    nudge.once('closed', () => {
      if (this.insertNudgeWindow === nudge) this.insertNudgeWindow = null
    })
    void nudge.loadURL(this.getRendererUrl('insert-nudge.html')).catch(() => {
      if (!nudge.isDestroyed()) nudge.close()
    })
  }

  public hideInsertNudge(): void {
    this.insertNudgeState = null
    const nudge = this.insertNudgeWindow
    if (nudge && !nudge.isDestroyed() && nudge.isVisible()) nudge.hide()
  }

  private positionInsertNudge(nudge: BrowserWindow, state: InsertNudgeState): void {
    // The cursor marks the display the person is working on, which may not be the target app's.
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const bounds = placeInsertNudge(state, nudge.isVisible(), workArea)
    if (bounds) nudge.setBounds(bounds)
  }

  public setOnboardingCloseHandler(handler: (() => void) | null): void {
    this.onboardingCloseHandler = handler
  }

  private setOnboardingWindowHeight(height: OnboardingWindowHeight): void {
    const onboarding = this.onboardingWindow
    if (!onboarding || onboarding.isDestroyed()) return
    const bounds = onboarding.getBounds()
    const nextHeight =
      height === 'intro'
        ? WindowManager.ONBOARDING_WINDOW.introHeight
        : WindowManager.ONBOARDING_WINDOW.interiorHeight
    if (bounds.height === nextHeight) return
    onboarding.setBounds(
      {
        x: bounds.x,
        y: bounds.y,
        width: WindowManager.ONBOARDING_WINDOW.width,
        height: nextHeight
      },
      process.platform === 'darwin'
    )
  }

  /**
   * Clean up resources
   */
  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.OPEN_EXTERNAL_LINK)
    ipcMain.removeHandler(IpcChannels.SET_ONBOARDING_WINDOW_HEIGHT)
    if (this.fullAppWindow && !this.fullAppWindow.isDestroyed()) {
      this.fullAppWindow.close()
    }
    this.fullAppWindow = null
    if (this.onboardingWindow && !this.onboardingWindow.isDestroyed()) {
      this.onboardingWindow.close()
    }
    this.onboardingWindow = null
    this.onboardingCloseHandler = null
    if (this.menuBarHintWindow && !this.menuBarHintWindow.isDestroyed()) {
      this.menuBarHintWindow.close()
    }
    this.menuBarHintWindow = null
    if (this.insertNudgeWindow && !this.insertNudgeWindow.isDestroyed()) {
      this.insertNudgeWindow.close()
    }
    this.insertNudgeWindow = null
    this.insertNudgeState = null
    if (this.editorOverlayWindow && !this.editorOverlayWindow.isDestroyed()) {
      this.editorOverlayWindow.close()
    }
    this.editorOverlayWindow = null
    this.stopV2OverlayTimers()
  }

  /** Creates the fixed, persistent V2 overlay without showing it. */
  public createV2OverlayWindow(): BrowserWindow {
    if (this.editorOverlayWindow && !this.editorOverlayWindow.isDestroyed()) {
      return this.editorOverlayWindow
    }

    const activeDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const pillCenter = this.overlayV2Placement.getCenterForDisplay(
      activeDisplay,
      screen.getAllDisplays()
    )
    const windowPosition = getWindowPositionForPillCenter(pillCenter)

    this.editorOverlayWindow = new BrowserWindow({
      width: OVERLAY_WINDOW.width,
      height: OVERLAY_WINDOW.height,
      x: windowPosition.x,
      y: windowPosition.y,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      // The verified fixture-audio launch mode makes this one disposable
      // overlay focusable so macOS accessibility automation can address its
      // real controls. Normal development and production retain the
      // non-activating, focus-preserving panel behavior.
      focusable: this.e2eFixtureLaunch,
      acceptFirstMouse: true,
      roundedCorners: false,
      show: false,
      // macOS: a non-activating NSPanel receives clicks without the target app's
      // window resigning key status, so clicking the pill never disturbs the
      // focused text field and insert can paste without a focus-restore dance.
      ...(process.platform === 'darwin' && !this.e2eFixtureLaunch
        ? { type: 'panel' as const, hiddenInMissionControl: true }
        : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })

    const overlay = this.editorOverlayWindow
    this.overlayV2TerminalFailureSignaled = false
    this.registerRendererSurface(overlay, this.getRendererEntrypoint('overlay.html'))
    this.positionV2OverlayWindow(overlay, windowPosition)
    overlay.setAlwaysOnTop(true, 'screen-saver')
    this.setV2OverlayIgnoreMouseEvents(true)
    if (process.platform === 'darwin') {
      // Keep the overlay from changing the app's activation policy while it
      // moves between workspaces. Saywave remains a normal Dock app, while the
      // non-activating panel preserves focus in the user's target application.
      overlay.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }

    logger.info('overlay-route-loading')
    void overlay.loadURL(this.getRendererUrl('overlay.html'))

    overlay.on('ready-to-show', () => {
      logger.info('overlay-ready-hidden')
    })
    overlay.on('show', () => this.startV2OverlayTimers())
    overlay.on('hide', () => this.stopV2OverlayTimers())
    overlay.webContents.on('render-process-gone', (_event, details) => {
      this.failSafeV2Overlay(`render-process-gone:${details.reason}`)
    })
    overlay.on('unresponsive', () => this.failSafeV2Overlay('renderer-unresponsive'))
    overlay.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      if (errorCode !== -3) this.failSafeV2Overlay(`did-fail-load:${errorDescription}`)
    })
    overlay.on('closed', () => {
      this.stopV2OverlayTimers()
      this.overlayV2Interactive = false
      this.editorOverlayWindow = null
      this.notifyV2OverlayTerminalFailure('window-closed')
    })

    logger.info('overlay-created')
    logger.info('cursor-fallback-enabled')
    return overlay
  }

  /** Places the hidden pill for this session, then shows it without activation. */
  public showV2Overlay(): void {
    const overlay = this.editorOverlayWindow
    if (!overlay || overlay.isDestroyed()) throw new Error('V2 overlay has not been prepared')

    // A renderer failure is terminal for the currently shown overlay session.
    // A later show begins a new session boundary and must be allowed to signal
    // its own terminal cleanup if this persistent BrowserWindow survives.
    this.overlayV2TerminalFailureSignaled = false

    if (overlay.isVisible()) return
    const placement = this.overlayV2Placement.resolveShowPlacement(
      screen,
      this.overlayV2FocusedWindowBoundsProvider
    )
    this.positionV2OverlayWindow(overlay, getWindowPositionForPillCenter(placement.center))
    this.overlayV2Interactive = false
    this.overlayV2InteractiveChangeHandler?.({ interactive: false, pointer: null })
    this.setV2OverlayIgnoreMouseEvents(true)
    overlay.showInactive()
    this.startV2OverlayTimers()
    overlay.setAlwaysOnTop(true, 'screen-saver')
    logger.info('overlay-shown')
  }

  /** Restores both visible-overlay timers after native or main-owned show transitions. */
  private startV2OverlayTimers(): void {
    this.startV2OverlayWatchdog()
    this.startV2OverlayCursorPoll()
  }

  /** Starts click-through recovery only after the persistent overlay is visible. */
  private startV2OverlayWatchdog(): void {
    const overlay = this.editorOverlayWindow
    this.overlayV2Watchdog.startWhenVisible(
      Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible())
    )
  }

  private runV2OverlayWatchdog(): void {
    const overlay = this.editorOverlayWindow
    if (!overlay || overlay.isDestroyed() || !overlay.isVisible() || this.overlayV2Interactive)
      return
    this.setV2OverlayIgnoreMouseEvents(true)
  }

  private stopV2OverlayTimers(): void {
    this.overlayV2Watchdog.stop()
    this.overlayV2CursorPoll.stop()
  }

  /** Starts pointer hit-testing only after the persistent overlay is visible. */
  private startV2OverlayCursorPoll(): void {
    const overlay = this.editorOverlayWindow
    this.overlayV2CursorPoll.startWhenVisible(
      Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible()),
      true
    )
  }

  private pollV2OverlayCursor(): void {
    const overlay = this.editorOverlayWindow
    if (!overlay || overlay.isDestroyed() || !overlay.isVisible()) return
    const cursor = screen.getCursorScreenPoint()
    const primaryMouseDown = this.overlayV2PrimaryMouseButtonPressed?.() ?? false
    if (this.overlayV2DragStart) {
      this.overlayV2DragStart.missedPrimarySamples = primaryMouseDown
        ? 0
        : this.overlayV2DragStart.missedPrimarySamples + 1
      const proposedCenter = {
        x:
          this.overlayV2DragStart.windowPosition.x +
          cursor.x -
          this.overlayV2DragStart.cursor.x +
          OVERLAY_WINDOW.width / 2,
        y:
          this.overlayV2DragStart.windowPosition.y +
          cursor.y -
          this.overlayV2DragStart.cursor.y +
          OVERLAY_WINDOW.height / 2
      }
      const clampedCenter = clampPillCenterForAllLayouts(
        proposedCenter,
        this.overlayV2DragStart.workArea
      )
      const position = getWindowPositionForPillCenter(clampedCenter)
      if (
        position.x !== this.overlayV2DragStart.windowPosition.x ||
        position.y !== this.overlayV2DragStart.windowPosition.y
      ) {
        this.overlayV2DragStart.moved = true
      }
      this.positionV2OverlayWindow(overlay, position)
      if (this.overlayV2DragStart.missedPrimarySamples >= 10) {
        this.completeV2OverlayDrag()
      }
    }
    const metrics = this.getV2OverlayDisplayMetrics(this.overlayV2Layout)
    if (!metrics) return
    const windowBounds = overlay.getBounds()
    const menuBounds = this.overlayV2MenuBounds
      ? {
          x: windowBounds.x + this.overlayV2MenuBounds.x,
          y: windowBounds.y + this.overlayV2MenuBounds.y,
          width: this.overlayV2MenuBounds.width,
          height: this.overlayV2MenuBounds.height
        }
      : null
    const cursorInsidePixels =
      (this.overlayV2PillHitTestingEnabled && pointIsInsideRect(cursor, metrics.pillBounds)) ||
      Boolean(menuBounds && pointIsInsideRect(cursor, menuBounds))
    const primaryMousePressed = primaryMouseDown && !this.overlayV2LastPrimaryMouseDown
    if (primaryMousePressed && cursorInsidePixels) this.overlayV2PointerCaptured = true
    if (menuBounds && primaryMousePressed && !cursorInsidePixels) {
      this.overlayV2OutsidePointerDownHandler?.()
    }
    const cursorInside = cursorInsidePixels || (primaryMouseDown && this.overlayV2PointerCaptured)
    if (!primaryMouseDown) this.overlayV2PointerCaptured = false
    this.overlayV2LastPrimaryMouseDown = primaryMouseDown
    this.setV2OverlayInteractive(cursorInside, {
      x: cursor.x - windowBounds.x,
      y: cursor.y - windowBounds.y
    })
  }

  /** Hides V2 and restores desktop click-through before returning. */
  public hideV2Overlay(): void {
    const overlay = this.editorOverlayWindow
    this.completeV2OverlayDrag()
    this.overlayV2Interactive = false
    this.overlayV2MenuBounds = null
    this.overlayV2LastPrimaryMouseDown = false
    this.overlayV2PointerCaptured = false
    this.overlayV2DragStart = null
    this.overlayV2InteractiveChangeHandler?.({ interactive: false, pointer: null })
    this.stopV2OverlayTimers()
    this.setV2OverlayIgnoreMouseEvents(true)
    if (overlay && !overlay.isDestroyed() && overlay.isVisible()) {
      overlay.hide()
      logger.info('overlay-hidden')
    }
  }

  public setV2OverlayInteractive(
    interactive: boolean,
    pointer: OverlayInteractiveStatePayload['pointer'] = null
  ): void {
    if (this.overlayV2Interactive === interactive) return
    this.overlayV2Interactive = interactive
    this.setV2OverlayIgnoreMouseEvents(!interactive)
    this.overlayV2InteractiveChangeHandler?.({ interactive, pointer })
    logger.info('overlay-interactivity-changed')
  }

  public setV2OverlayLayout(layout: OverlayLayout): void {
    if (this.overlayV2Layout === layout) return
    this.overlayV2Layout = layout
  }

  public setV2OverlayMenuBounds(bounds: OverlayRect | null): void {
    this.overlayV2MenuBounds = bounds
  }

  public setV2OverlayPillHitTestingEnabled(enabled: boolean): void {
    this.overlayV2PillHitTestingEnabled = enabled
  }

  public beginV2OverlayDrag(): void {
    const overlay = this.editorOverlayWindow
    if (!overlay || overlay.isDestroyed() || !overlay.isVisible()) return
    const [x, y] = overlay.getPosition()
    const pillCenter = {
      x: x + OVERLAY_WINDOW.width / 2,
      y: y + OVERLAY_WINDOW.height / 2
    }
    this.overlayV2PointerCaptured = true
    this.overlayV2DragStart = {
      cursor: screen.getCursorScreenPoint(),
      windowPosition: { x, y },
      workArea: screen.getDisplayNearestPoint(pillCenter).workArea,
      moved: false,
      missedPrimarySamples: 0
    }
    logger.info('overlay-drag-started')
  }

  public endV2OverlayDrag(): void {
    if (this.overlayV2DragStart) logger.info('overlay-drag-ended')
    this.completeV2OverlayDrag()
  }

  private completeV2OverlayDrag(): void {
    const drag = this.overlayV2DragStart
    const overlay = this.editorOverlayWindow
    if (drag?.moved && overlay && !overlay.isDestroyed()) {
      const bounds = overlay.getBounds()
      this.overlayV2Placement.rememberUserCenter(
        {
          x: bounds.x + OVERLAY_WINDOW.width / 2,
          y: bounds.y + OVERLAY_WINDOW.height / 2
        },
        drag.workArea
      )
    }
    this.overlayV2DragStart = null
    this.overlayV2PointerCaptured = false
  }

  public setV2GlobalPointerHandlers(
    primaryMouseButtonPressed: (() => boolean) | null,
    outsidePointerDown: (() => void) | null
  ): void {
    this.overlayV2PrimaryMouseButtonPressed = primaryMouseButtonPressed
    this.overlayV2OutsidePointerDownHandler = outsidePointerDown
    this.overlayV2LastPrimaryMouseDown = false
    this.overlayV2PointerCaptured = false
    this.overlayV2DragStart = null
  }

  public setV2NativeWindowOffsetter(
    offsetter: ((nativeHandle: Buffer, deltaX: number, deltaY: number) => boolean) | null
  ): void {
    this.overlayV2NativeWindowOffsetter = offsetter
  }

  public setV2FocusedWindowBoundsProvider(provider: (() => OverlayRect | null) | null): void {
    this.overlayV2FocusedWindowBoundsProvider = provider
  }

  /**
   * Routes are resolved here, never supplied by the overlay renderer, so a
   * compromised renderer cannot navigate the main window to an arbitrary path.
   */
  private static readonly overlayAppViewRoutes: Readonly<Record<OverlayAppView, string>> = {
    history: '/',
    transforms: '/prompts',
    settings: '/settings'
  }

  public showAppViewFromOverlay(view: OverlayAppView): void {
    const window = this.createFullAppWindow(WindowManager.overlayAppViewRoutes[view])
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }

  public isOverlaySender(senderId: number): boolean {
    const overlay = this.editorOverlayWindow
    return Boolean(overlay && !overlay.isDestroyed() && overlay.webContents.id === senderId)
  }

  public isInsertNudgeSender(senderId: number): boolean {
    const nudge = this.insertNudgeWindow
    return Boolean(nudge && !nudge.isDestroyed() && nudge.webContents.id === senderId)
  }

  public isOnboardingSender(senderId: number): boolean {
    const onboarding = this.onboardingWindow
    return Boolean(
      onboarding && !onboarding.isDestroyed() && onboarding.webContents.id === senderId
    )
  }

  public isFullAppSender(senderId: number): boolean {
    const fullApp = this.fullAppWindow
    return Boolean(fullApp && !fullApp.isDestroyed() && fullApp.webContents.id === senderId)
  }

  public isEditorSender(senderId: number): boolean {
    const editor = this.editorWindow
    return Boolean(editor && !editor.isDestroyed() && editor.webContents.id === senderId)
  }

  /**
   * Shared IPC authorization boundary. A webContents ID alone is insufficient:
   * navigation can retain it, so the sender must still be the trusted top frame
   * loading the local renderer entry document.
   */
  public assertTrustedRenderer(event: IpcSenderEventLike): void {
    const frame = event.senderFrame
    const senderUrl = frame?.url ?? event.sender.getURL()
    if (
      !isSenderMainFrame(event) ||
      !this.trustedRendererContents.has(event.sender.id) ||
      !isAllowedAppUrl(senderUrl, this.trustedRendererContents.get(event.sender.id)!)
    ) {
      throw new Error('Unauthorized renderer')
    }
  }

  private isTrustedRenderer(event: IpcSenderEventLike): boolean {
    try {
      this.assertTrustedRenderer(event)
      return true
    } catch {
      return false
    }
  }

  public assertTrustedOverlayRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isOverlaySender(event.sender.id)) throw new Error('Unauthorized renderer')
  }

  public assertTrustedInsertNudgeRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isInsertNudgeSender(event.sender.id)) throw new Error('Unauthorized renderer')
  }

  public assertTrustedOnboardingRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isOnboardingSender(event.sender.id)) throw new Error('Unauthorized renderer')
  }

  public assertTrustedOnboardingOrFullAppRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isOnboardingSender(event.sender.id) && !this.isFullAppSender(event.sender.id)) {
      throw new Error('Unauthorized renderer')
    }
  }

  public assertTrustedEditorRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isEditorSender(event.sender.id)) throw new Error('Unauthorized renderer')
  }

  public assertTrustedFullAppRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isFullAppSender(event.sender.id)) throw new Error('Unauthorized renderer')
  }

  /**
   * Read-only widening for state the overlay already draws. The recording pill
   * labels its controls with the live shortcuts, so it must be able to read the
   * snapshot; every shortcut *mutation* stays full-app only.
   */
  public assertTrustedFullAppOrOverlayRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isFullAppSender(event.sender.id) && !this.isOverlaySender(event.sender.id)) {
      throw new Error('Unauthorized renderer')
    }
  }

  public assertTrustedFullAppOrEditorRenderer(event: IpcSenderEventLike): void {
    this.assertTrustedRenderer(event)
    if (!this.isFullAppSender(event.sender.id) && !this.isEditorSender(event.sender.id)) {
      throw new Error('Unauthorized renderer')
    }
  }

  private registerRendererSurface(window: BrowserWindow, entrypoint: string): void {
    const contents = window.webContents
    this.trustedRendererContents.set(contents.id, entrypoint)
    this.installNavigationPolicy(window, entrypoint)
    contents.once('destroyed', () => this.trustedRendererContents.delete(contents.id))
  }

  private installNavigationPolicy(window: BrowserWindow, entrypoint: string): void {
    const blockUnapprovedNavigation = (event: Electron.Event, targetUrl: string): void => {
      if (!isAllowedAppUrl(targetUrl, entrypoint)) event.preventDefault()
    }
    window.webContents.on('will-navigate', blockUnapprovedNavigation)
    window.webContents.on('will-redirect', blockUnapprovedNavigation)
    window.webContents.setWindowOpenHandler((details) => {
      if (isAllowedExternalUrl(details.url)) {
        void this.openExternal(details.url).catch(() => undefined)
      }
      return { action: 'deny' }
    })
  }

  private getAppIconPath(): string {
    return app.isPackaged
      ? join(process.resourcesPath, 'app-icon.png')
      : join(app.getAppPath(), 'resources', 'app-icon.png')
  }

  private getRendererEntrypoint(document: string): string {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      return new URL(document, `${process.env['ELECTRON_RENDERER_URL']}/`).toString()
    }
    return pathToFileURL(join(__dirname, '../renderer', document)).toString()
  }

  private getRendererUrl(
    document: string,
    { hash, message }: { hash?: string; message?: string } = {}
  ): string {
    const url = new URL(this.getRendererEntrypoint(document))
    if (hash) url.hash = hash
    if (message) url.searchParams.set('message', message)
    return url.toString()
  }

  public setV2RendererFailureHandler(handler: ((reason: string) => void) | null): void {
    this.overlayV2FailureHandler = handler
  }

  public setV2InteractiveChangeHandler(
    handler: ((state: OverlayInteractiveStatePayload) => void) | null
  ): void {
    this.overlayV2InteractiveChangeHandler = handler
  }

  public getV2OverlayDisplayMetrics(layout: OverlayLayout): OverlayDisplayMetrics | null {
    const overlay = this.editorOverlayWindow
    if (!overlay || overlay.isDestroyed()) return null
    const windowBounds = overlay.getBounds()
    const pillInWindow = getPillBoundsInOverlay(layout)
    const pillBounds: OverlayRect = {
      x: windowBounds.x + pillInWindow.x,
      y: windowBounds.y + pillInWindow.y,
      width: pillInWindow.width,
      height: pillInWindow.height
    }
    const display = screen.getDisplayNearestPoint({
      x: Math.round(pillBounds.x + pillBounds.width / 2),
      y: Math.round(pillBounds.y + pillBounds.height / 2)
    })
    return {
      displayId: display.id,
      windowBounds,
      pillBounds,
      workArea: display.workArea
    }
  }

  public getV2OverlayMetrics(): OverlayDisplayMetrics | null {
    return this.getV2OverlayDisplayMetrics(this.overlayV2Layout)
  }

  public getOverlayDebugState(): {
    visible: boolean
    bounds: Electron.Rectangle | null
    webContentsId: number | null
    interactive: boolean
  } {
    const overlay = this.editorOverlayWindow
    return {
      visible: Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible()),
      bounds: overlay && !overlay.isDestroyed() ? overlay.getBounds() : null,
      webContentsId: overlay && !overlay.isDestroyed() ? overlay.webContents.id : null,
      interactive: this.overlayV2Interactive
    }
  }

  private setV2OverlayIgnoreMouseEvents(ignore: boolean): void {
    const overlay = this.editorOverlayWindow
    if (!overlay || overlay.isDestroyed()) return
    if (this.overlayV2IgnoreDisabled) {
      overlay.setIgnoreMouseEvents(false)
      return
    }
    overlay.setIgnoreMouseEvents(ignore, { forward: true })
  }

  private positionV2OverlayWindow(overlay: BrowserWindow, position: Electron.Point): void {
    overlay.setBounds(
      {
        x: position.x,
        y: position.y,
        width: OVERLAY_WINDOW.width,
        height: OVERLAY_WINDOW.height
      },
      false
    )
    const constrainedBounds = overlay.getBounds()
    if (
      (constrainedBounds.x !== position.x || constrainedBounds.y !== position.y) &&
      this.overlayV2NativeWindowOffsetter
    ) {
      const nativePositioned = this.overlayV2NativeWindowOffsetter(
        overlay.getNativeWindowHandle(),
        position.x - constrainedBounds.x,
        position.y - constrainedBounds.y
      )
      if (!nativePositioned) console.warn('[OverlayV2] Native positioner rejected window handle')
    }
  }

  private failSafeV2Overlay(reason: string): void {
    console.error(`[OverlayV2] Fail-safe activated: ${reason}`)
    this.overlayV2Interactive = false
    this.stopV2OverlayTimers()
    this.setV2OverlayIgnoreMouseEvents(true)
    const overlay = this.editorOverlayWindow
    if (overlay && !overlay.isDestroyed()) {
      overlay.hide()
      console.error('[OverlayV2] Fail-safe state', {
        visible: overlay.isVisible(),
        interactive: this.overlayV2Interactive,
        bounds: overlay.getBounds()
      })
    }
    this.notifyV2OverlayTerminalFailure(reason)
  }

  /** A destroyed overlay must end its live session, but only once per window. */
  private notifyV2OverlayTerminalFailure(reason: string): void {
    if (this.overlayV2TerminalFailureSignaled) return
    this.overlayV2TerminalFailureSignaled = true
    this.overlayV2FailureHandler?.(reason)
  }

  /**
   * Creates and shows the dedicated, focusable Review window.
   * @param transcript The transcript text to review
   * @param historyItemId Optional history item ID for tracking edits
   */
  public createOrShowEditorWindow(
    transcript: string,
    historyItemId?: string,
    incomplete = false
  ): void {
    logger.info('review-requested')
    if (this.editorWindow && !this.editorWindow.isDestroyed()) {
      this.editorWindow.focus()
      this.sendMessageToEditorWindow(IpcChannels.DISPLAY_TRANSCRIPT_IN_EDITOR, {
        transcript,
        historyItemId,
        incomplete
      })
      return
    }

    const savedEditorPos = this.getLastEditorWindowPosition()
    let editorDefaultPos: { x: number; y: number }
    if (savedEditorPos && screen.getAllDisplays().some((d) => d.id === savedEditorPos.displayId)) {
      editorDefaultPos = { x: savedEditorPos.x, y: savedEditorPos.y }
    } else {
      editorDefaultPos = {
        x: Math.round((screen.getPrimaryDisplay().workArea.width - 700) / 2),
        y: Math.round((screen.getPrimaryDisplay().workArea.height - 500) / 2)
      }
    }

    this.editorWindow = new BrowserWindow({
      width: 700,
      height: 500,
      minWidth: WindowManager.EDITOR_WINDOW_MIN.width,
      minHeight: WindowManager.EDITOR_WINDOW_MIN.height,
      show: false,
      frame: true,
      resizable: true,
      alwaysOnTop: false,
      skipTaskbar: false,
      transparent: false,
      focusable: true,
      x: editorDefaultPos.x,
      y: editorDefaultPos.y,
      // Standard macOS inset title bar. The traffic lights are deliberately left at their
      // default position; EditorWindow.tsx sizes its header to match them instead.
      titleBarStyle: 'hiddenInset',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      },
      // Must match the renderer's `bg-container-1` so there is no flash before first paint.
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1C1C1C' : '#FFFFFF'
    })

    this.registerRendererSurface(this.editorWindow, this.getRendererEntrypoint('editor.html'))

    void this.editorWindow.loadURL(this.getRendererUrl('editor.html'))

    this.editorWindow.on('ready-to-show', () => {
      this.editorWindow?.show()
      this.sendMessageToEditorWindow(IpcChannels.DISPLAY_TRANSCRIPT_IN_EDITOR, {
        transcript,
        historyItemId,
        incomplete
      })
    })

    this.editorWindow.on('closed', () => {
      this.editorWindow = null
    })

    if (this.editorWindow) {
      this.editorWindow.on('move', () => {
        const [x, y] = this.editorWindow!.getPosition()
        const display = screen.getDisplayNearestPoint({ x, y })
        this.setLastEditorWindowPosition({ x, y, displayId: display.id })
      })
      this.editorWindow.on('close', () => {
        const [x, y] = this.editorWindow!.getPosition()
        const display = screen.getDisplayNearestPoint({ x, y })
        this.setLastEditorWindowPosition({ x, y, displayId: display.id })
      })
    }
  }

  /**
   * Closes the editor window if open.
   */
  public closeEditorWindow(): void {
    if (this.editorWindow && !this.editorWindow.isDestroyed()) {
      this.editorWindow.destroy() // Mimic user clicking the stop light
      this.editorWindow = null
    }
  }

  /**
   * Get the last editor window position from persistent store
   */
  private getLastEditorWindowPosition(): EditorWindowPosition | null {
    const pos = this.store.get('editorWindowPosition', null) as EditorWindowPosition | null
    logger.info('editor-position-restored')
    return pos
  }

  /**
   * Set the last editor window position in persistent store
   */
  private setLastEditorWindowPosition(pos: EditorWindowPosition): void {
    logger.info('editor-position-saved')
    this.store.set('editorWindowPosition', pos)
  }

  /**
   * Send a message to a specific window's renderer process
   * @param window The target window
   * @param channel The IPC channel to send on
   * @param args The arguments to send
   */
  private sendMessageToWindow(
    window: BrowserWindow | null,
    channel: string,
    ...args: unknown[]
  ): void {
    if (window && !window.isDestroyed()) {
      window.webContents.send(channel, ...args)
    } else {
      // The full app window is normally absent during tray-only dictation.
      logger.info('full-app-message-skipped')
    }
  }

  /**
   * Send a message to the full app window's renderer process
   */
  public sendMessageToFullApp(channel: string, ...args: unknown[]): void {
    this.sendMessageToWindow(this.fullAppWindow, channel, ...args)
  }

  /**
   * Send a message to all windows (currently just full app window)
   */
  public broadcastMessage(channel: string, ...args: unknown[]): void {
    this.sendMessageToFullApp(channel, ...args)
  }

  /**
   * Sends a message specifically to the editor overlay window if it exists.
   */
  public sendMessageToEditorOverlay(channel: string, ...args: unknown[]): void {
    if (this.editorOverlayWindow && !this.editorOverlayWindow.isDestroyed()) {
      try {
        this.editorOverlayWindow.webContents.send(channel, ...args)
      } catch {
        console.warn(`[WindowManager] Overlay renderer rejected '${channel}' after failure`)
        this.failSafeV2Overlay(`ipc-send-failed:${channel}`)
      }
    } else {
      console.warn(
        `[WindowManager] Attempted to send IPC message to non-existent overlay: ${channel}`
      )
    }
  }

  /**
   * Sends a message specifically to the editor window if it exists.
   */
  public sendMessageToEditorWindow(channel: string, ...args: unknown[]): void {
    if (this.editorWindow && !this.editorWindow.isDestroyed()) {
      this.editorWindow.webContents.send(channel, ...args)
    }
  }

  /**
   * Check if the editor window is currently focused and visible
   * @returns true if editor window exists, is visible, and focused
   */
  public isEditorWindowFocusedAndVisible(): boolean {
    if (!this.editorWindow || this.editorWindow.isDestroyed()) {
      return false
    }
    return this.editorWindow.isVisible() && this.editorWindow.isFocused()
  }
}
