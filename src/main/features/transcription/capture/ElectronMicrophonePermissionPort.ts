import { systemPreferences } from 'electron'

import type { MicrophonePermissionPort, MicrophonePermissionStatus } from './MicrophoneCapturePort'

const KNOWN_STATUSES: readonly MicrophonePermissionStatus[] = [
  'granted',
  'denied',
  'restricted',
  'not-determined'
]

/** Reads and, when still undecided, requests the app's microphone permission through Electron. */
export class ElectronMicrophonePermissionPort implements MicrophonePermissionPort {
  public getStatus(): MicrophonePermissionStatus {
    try {
      const status = systemPreferences.getMediaAccessStatus('microphone')
      return KNOWN_STATUSES.includes(status as MicrophonePermissionStatus)
        ? (status as MicrophonePermissionStatus)
        : 'unknown'
    } catch {
      return 'unknown'
    }
  }

  public async request(): Promise<boolean> {
    try {
      return await systemPreferences.askForMediaAccess('microphone')
    } catch {
      return false
    }
  }
}
