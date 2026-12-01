import { ipcMain } from 'electron'

import { IpcChannels } from '@common/ipcEvents'
import { requireTrustedRenderer, type IpcSenderAuthorizer } from '../../services/RendererSecurity'

import type { TranscriptionWorkflowService } from './TranscriptionWorkflowService'

/** Exposes the transcription model roster to the overlay and Settings UI. */
export class AvailableTranscriptionModelsIpcHandlers {
  constructor(
    private readonly transcriptionService: TranscriptionWorkflowService,
    private readonly senderAuthorizer: IpcSenderAuthorizer
  ) {}

  public register(): void {
    ipcMain.handle(IpcChannels.GET_AVAILABLE_TRANSCRIPTION_MODELS, async (event) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        return await this.transcriptionService.getAvailableModels()
      } catch {
        console.error('Main: Available-transcription-model lookup failed')
        throw new Error('Unable to retrieve transcription models')
      }
    })
    ipcMain.handle(IpcChannels.HAS_AVAILABLE_SELECTED_TRANSCRIPTION_MODEL, async (event) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      try {
        return await this.transcriptionService.hasAvailableSelectedModel()
      } catch {
        console.error('Main: Selected-transcription-model readiness lookup failed')
        return false
      }
    })
  }

  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.GET_AVAILABLE_TRANSCRIPTION_MODELS)
    ipcMain.removeHandler(IpcChannels.HAS_AVAILABLE_SELECTED_TRANSCRIPTION_MODEL)
  }
}
