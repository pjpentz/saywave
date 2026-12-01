import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'

import { IpcChannels } from '@common/ipcEvents'
import { isInsertNudgeActionPayload, type InsertNudgeState } from '@common/types/insertNudge'

import type { WindowManager } from '../../services/WindowManager'
import type { TargetedExternalInsertAdapter } from './TargetedExternalInsertAdapter'

/** The nudge window may only read its own state and answer the waiting dictation. */
export class InsertNudgeIpcHandlers {
  constructor(
    private readonly windowManager: WindowManager,
    private readonly targetedInsert: Pick<
      TargetedExternalInsertAdapter,
      'insertNow' | 'copyInstead' | 'dismiss'
    >
  ) {}

  public register(): void {
    ipcMain.handle(IpcChannels.INSERT_NUDGE_GET_STATE, this.handleGetState)
    ipcMain.on(IpcChannels.INSERT_NUDGE_ACTION, this.handleAction)
  }

  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.INSERT_NUDGE_GET_STATE)
    ipcMain.removeListener(IpcChannels.INSERT_NUDGE_ACTION, this.handleAction)
  }

  private readonly handleGetState = (event: IpcMainInvokeEvent): InsertNudgeState | null => {
    this.windowManager.assertTrustedInsertNudgeRenderer(event)
    return this.windowManager.getInsertNudgeState()
  }

  private readonly handleAction = (event: IpcMainEvent, payload: unknown): void => {
    try {
      this.windowManager.assertTrustedInsertNudgeRenderer(event)
    } catch {
      console.warn('[InsertNudge] Rejected action from an unauthorized sender')
      return
    }
    if (!isInsertNudgeActionPayload(payload)) {
      console.warn('[InsertNudge] Rejected malformed action')
      return
    }
    if (payload.action === 'insert-now') this.targetedInsert.insertNow()
    else if (payload.action === 'copy') this.targetedInsert.copyInstead()
    else this.targetedInsert.dismiss()
  }
}
