import { ipcMain } from 'electron'

import { IpcChannels } from '../../../common/ipcEvents'
import type { DefaultMicrophoneNameResult } from '../../../common/types/microphone'
import type { WindowManager } from '../../services/WindowManager'

export interface DefaultMicrophoneNamePort {
  getDefaultMicrophoneName(): string | null
}

/** Exposes one passive display-name read to the Settings renderer. */
export class MicrophoneDeviceIpcHandlers {
  public constructor(
    private readonly microphone: DefaultMicrophoneNamePort,
    private readonly windowManager: WindowManager
  ) {}

  public register(): void {
    ipcMain.handle(
      IpcChannels.GET_DEFAULT_MICROPHONE_NAME,
      (event): DefaultMicrophoneNameResult => {
        this.windowManager.assertTrustedFullAppRenderer(event)
        try {
          const name = this.microphone.getDefaultMicrophoneName()
          const normalized = name?.trim()
          return { status: 'success', name: normalized ? normalized.slice(0, 200) : null }
        } catch {
          return { status: 'error', code: 'MICROPHONE_NAME_UNAVAILABLE', name: null }
        }
      }
    )
  }

  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.GET_DEFAULT_MICROPHONE_NAME)
  }
}
