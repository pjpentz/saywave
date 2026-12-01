import { app, shell, systemPreferences } from 'electron'

import { type PermissionAppLifecycle, type PermissionNativePort } from './PermissionService'
import type { MicrophonePermissionState } from '../../../common/types/onboarding'

const microphoneStatuses: Record<string, MicrophonePermissionState> = {
  granted: 'granted',
  denied: 'denied',
  restricted: 'restricted',
  'not-determined': 'not-determined'
}

/** Production adapter for the PermissionService's passive Electron/macOS ports. */
export class ElectronPermissionReadinessPort implements PermissionNativePort {
  public readonly platform = process.platform

  public getMicrophoneStatus(): MicrophonePermissionState {
    try {
      return microphoneStatuses[systemPreferences.getMediaAccessStatus('microphone')] ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  public isAccessibilityTrusted(): boolean {
    if (process.platform !== 'darwin') return false
    try {
      // `false` is essential: passive readiness never opens a macOS prompt.
      return systemPreferences.isTrustedAccessibilityClient(false)
    } catch {
      return false
    }
  }

  public async openExternal(url: string): Promise<void> {
    await shell.openExternal(url)
  }

  public async relaunch(): Promise<void> {
    app.relaunch()
    app.exit(0)
  }
}

export const electronPermissionAppLifecycle: PermissionAppLifecycle = {
  onFocus(listener) {
    app.on('browser-window-focus', listener)
    return () => app.off('browser-window-focus', listener)
  }
}
