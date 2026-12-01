import { EventEmitter } from 'events'

import type {
  AccessibilityPermissionState,
  MicrophonePermissionState,
  OnboardingPermissionKind,
  OnboardingPermissionProbe,
  OpenPermissionSettingsResult
} from '../../../common/types/onboarding'

export const MACOS_PERMISSION_SETTINGS_URLS: Readonly<Record<OnboardingPermissionKind, string>> = {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
}

export interface PermissionNativePort {
  readonly platform: NodeJS.Platform
  getMicrophoneStatus(): MicrophonePermissionState
  isAccessibilityTrusted(): boolean
  openExternal(url: string): Promise<void>
  relaunch(): Promise<void>
}

export interface PermissionClock {
  setTimeout(callback: () => void, milliseconds: number): ReturnType<typeof setTimeout>
  clearTimeout(timeout: ReturnType<typeof setTimeout>): void
}

export interface PermissionAppLifecycle {
  onFocus(listener: () => void): () => void
}

export type RelaunchForAccessibilityResult =
  | { status: 'success' }
  | { status: 'error'; code: 'RELAUNCH_NOT_REQUIRED' | 'RELAUNCH_FAILED'; message: string }

export interface PermissionServiceOptions {
  native: PermissionNativePort
  lifecycle: PermissionAppLifecycle
  clock?: PermissionClock
  pollingIntervalMilliseconds?: number
  maximumFocusPolls?: number
}

const systemClock: PermissionClock = { setTimeout, clearTimeout }

/**
 * Owns passive native permission state. Renderer-owned microphone capture is
 * the only path that may produce the browser media prompt or live meter.
 */
export class PermissionService extends EventEmitter {
  private probe: OnboardingPermissionProbe = {
    microphone: 'unknown',
    accessibility: 'unknown'
  }
  private lastAccessibilityTrust: boolean | null = null
  private accessibilityRelaunchRequired = false
  private pollTimeout: ReturnType<typeof setTimeout> | null = null
  private remainingFocusPolls = 0
  private readonly unsubscribeFromFocus: () => void
  private readonly clock: PermissionClock
  private readonly pollingIntervalMilliseconds: number
  private readonly maximumFocusPolls: number

  public constructor(private readonly options: PermissionServiceOptions) {
    super()
    this.clock = options.clock ?? systemClock
    this.pollingIntervalMilliseconds = options.pollingIntervalMilliseconds ?? 500
    this.maximumFocusPolls = options.maximumFocusPolls ?? 8
    this.refresh()
    this.unsubscribeFromFocus = options.lifecycle.onFocus(this.handleFocus)
  }

  public getProbe(): OnboardingPermissionProbe {
    return { ...this.probe }
  }

  /** Performs status reads only; it never asks either operating-system permission. */
  public refresh(): OnboardingPermissionProbe {
    const next: OnboardingPermissionProbe = {
      microphone: this.readMicrophone(),
      accessibility: this.readAccessibility()
    }
    if (
      next.microphone !== this.probe.microphone ||
      next.accessibility !== this.probe.accessibility
    ) {
      this.probe = next
      this.emit('changed', this.getProbe())
    }
    return this.getProbe()
  }

  public onProbeChanged(listener: (probe: OnboardingPermissionProbe) => void): () => void {
    this.on('changed', listener)
    return () => this.off('changed', listener)
  }

  public async openSystemSettings(
    kind: OnboardingPermissionKind
  ): Promise<OpenPermissionSettingsResult> {
    if (this.options.native.platform !== 'darwin') {
      return {
        status: 'error',
        code: 'UNSUPPORTED_PLATFORM',
        message: 'Permission settings must be opened manually on this platform.'
      }
    }
    try {
      await this.options.native.openExternal(MACOS_PERMISSION_SETTINGS_URLS[kind])
      return { status: 'success' }
    } catch {
      return {
        status: 'error',
        code: 'OPEN_SETTINGS_FAILED',
        message: 'System Settings could not be opened. Open Privacy & Security manually.'
      }
    }
  }

  public async relaunchForAccessibility(): Promise<RelaunchForAccessibilityResult> {
    if (this.probe.accessibility !== 'relaunch-required') {
      return {
        status: 'error',
        code: 'RELAUNCH_NOT_REQUIRED',
        message: 'Accessibility is not waiting for an app relaunch.'
      }
    }
    try {
      await this.options.native.relaunch()
      return { status: 'success' }
    } catch {
      return {
        status: 'error',
        code: 'RELAUNCH_FAILED',
        message: 'The app could not relaunch automatically. Quit and reopen it manually.'
      }
    }
  }

  public dispose(): void {
    this.stopPolling()
    this.unsubscribeFromFocus()
    this.removeAllListeners()
  }

  private readonly handleFocus = (): void => {
    this.remainingFocusPolls = this.maximumFocusPolls
    this.refresh()
    if (this.probe.accessibility === 'not-granted' || this.probe.accessibility === 'unknown') {
      this.schedulePoll()
    }
  }

  private schedulePoll(): void {
    if (this.pollTimeout || this.remainingFocusPolls <= 0) return
    this.pollTimeout = this.clock.setTimeout(() => {
      this.pollTimeout = null
      this.remainingFocusPolls -= 1
      this.refresh()
      if (this.probe.accessibility === 'not-granted' || this.probe.accessibility === 'unknown') {
        this.schedulePoll()
      }
    }, this.pollingIntervalMilliseconds)
  }

  private stopPolling(): void {
    if (!this.pollTimeout) return
    this.clock.clearTimeout(this.pollTimeout)
    this.pollTimeout = null
    this.remainingFocusPolls = 0
  }

  private readMicrophone(): MicrophonePermissionState {
    try {
      return this.options.native.getMicrophoneStatus()
    } catch {
      return 'unknown'
    }
  }

  private readAccessibility(): AccessibilityPermissionState {
    let trusted: boolean
    try {
      trusted = this.options.native.isAccessibilityTrusted()
    } catch {
      return 'unknown'
    }

    if (trusted && this.lastAccessibilityTrust === false) {
      this.accessibilityRelaunchRequired = true
    } else if (!trusted) {
      this.accessibilityRelaunchRequired = false
    }
    this.lastAccessibilityTrust = trusted

    if (!trusted) return 'not-granted'
    return this.accessibilityRelaunchRequired ? 'relaunch-required' : 'ready'
  }
}
