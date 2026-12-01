import { ipcMain, type IpcMainEvent } from 'electron'
import {
  IpcChannels,
  GetAllHistoryResponse,
  SaveHistoryResponse,
  UpdateHistoryResponse,
  GetHistoryItemResponse,
  ClearHistoryResponse
} from '../../../common/ipcEvents'
import { HistoryService } from './HistoryService'
import { WindowManager } from '../../services/WindowManager'
import { HistoryAutosaveQueue } from './HistoryAutosaveQueue'
import { requireTrustedRenderer } from '../../services/RendererSecurity'
import { isBoundedIdentifier, isHistoryText } from '../../../common/rendererPayloadValidation'
import { SafeLogger } from '../../services/SafeLogger'

const logger = new SafeLogger('History')

/**
 * Handles IPC communication for history data operations
 */
export class DataIpcHandlers {
  private readonly autosaves: HistoryAutosaveQueue

  constructor(
    private readonly historyService: HistoryService,
    private readonly windowManager: WindowManager
  ) {
    this.autosaves = new HistoryAutosaveQueue({
      update: (id, text, editorState, formattedText) =>
        this.historyService.updateHistoryItemWithResult(id, text, editorState, formattedText),
      notifyChanged: () => this.windowManager.broadcastMessage(IpcChannels.HISTORY_UPDATED),
      notifyMissing: (id) =>
        console.warn(`Main: History autosave skipped; item ${id} was not found`),
      notifyFailure: () => console.error('Main: History autosave failed')
    })
  }

  /**
   * Register all data-related IPC handlers (history only)
   */
  public register(): void {
    ipcMain.on(IpcChannels.AUTOSAVE_HISTORY_ITEM, this.handleAutosaveHistoryItem)

    ipcMain.handle(IpcChannels.GET_ALL_HISTORY, async (event): Promise<GetAllHistoryResponse> => {
      requireTrustedRenderer(this.windowManager, event)
      try {
        logger.info('list-requested')
        const history = await this.historyService.getAllHistoryItems()
        return { status: 'success', data: history }
      } catch {
        console.error('Main: History lookup failed')
        return {
          status: 'error',
          code: 'HISTORY_FETCH_FAILED',
          message: 'Failed to get history',
          errorDetails: undefined
        }
      }
    })

    ipcMain.handle(
      IpcChannels.SAVE_HISTORY_ITEM,
      async (event, transcript: string): Promise<SaveHistoryResponse> => {
        requireTrustedRenderer(this.windowManager, event)
        if (!isHistoryText(transcript)) {
          return {
            status: 'error',
            code: 'HISTORY_SAVE_FAILED',
            message: 'The history text is not valid'
          }
        }
        try {
          logger.info('save-requested')
          const savedItem = await this.historyService.addHistoryItem(transcript)
          return { status: 'success', data: savedItem }
        } catch {
          console.error('Main: History save failed')
          return {
            status: 'error',
            code: 'HISTORY_SAVE_FAILED',
            message: 'Failed to save history item',
            errorDetails: undefined
          }
        }
      }
    )

    ipcMain.handle(
      IpcChannels.UPDATE_HISTORY_ITEM,
      async (event, id: string, editedText: string): Promise<UpdateHistoryResponse> => {
        requireTrustedRenderer(this.windowManager, event)
        if (!isBoundedIdentifier(id) || !isHistoryText(editedText)) {
          return {
            status: 'error',
            code: 'HISTORY_UPDATE_FAILED',
            message: 'The history update is not valid'
          }
        }
        try {
          logger.info('update-requested')
          const updateResult = await this.historyService.updateHistoryItemWithResult(id, editedText)
          if (!updateResult.item) {
            return {
              status: 'error',
              code: 'HISTORY_NOT_FOUND',
              message: 'History item not found'
            }
          }

          // Broadcast history update event to refresh UI
          if (updateResult.changed) {
            this.windowManager.broadcastMessage(IpcChannels.HISTORY_UPDATED)
            logger.info('update-broadcast')
          }

          return { status: 'success', data: updateResult.item }
        } catch {
          console.error('Main: History update failed')
          return {
            status: 'error',
            code: 'HISTORY_UPDATE_FAILED',
            message: 'Failed to update history item',
            errorDetails: undefined
          }
        }
      }
    )

    ipcMain.handle(
      IpcChannels.GET_HISTORY_ITEM,
      async (event, id: string): Promise<GetHistoryItemResponse> => {
        requireTrustedRenderer(this.windowManager, event)
        if (!isBoundedIdentifier(id)) {
          return { status: 'error', code: 'HISTORY_NOT_FOUND', message: 'History item not found' }
        }
        try {
          logger.info('item-requested')
          const item = await this.historyService.getHistoryItem(id)
          if (!item) {
            return {
              status: 'error',
              code: 'HISTORY_NOT_FOUND',
              message: 'History item not found'
            }
          }
          return { status: 'success', data: item }
        } catch {
          console.error('Main: History item lookup failed')
          return {
            status: 'error',
            code: 'HISTORY_FETCH_FAILED',
            message: 'Failed to get history item',
            errorDetails: undefined
          }
        }
      }
    )

    ipcMain.handle(IpcChannels.DELETE_HISTORY_ITEM, async (event, id: string) => {
      requireTrustedRenderer(this.windowManager, event)
      if (!isBoundedIdentifier(id)) {
        return {
          status: 'error',
          code: 'HISTORY_DELETE_FAILED',
          message: 'History item not found'
        }
      }
      try {
        logger.info('delete-requested')
        const success = await this.historyService.deleteHistoryItem(id)
        if (!success) {
          return {
            status: 'error',
            code: 'HISTORY_DELETE_FAILED',
            message: 'History item not found'
          }
        }
        return { status: 'success' }
      } catch {
        console.error('Main: History deletion failed')
        return {
          status: 'error',
          code: 'HISTORY_DELETE_FAILED',
          message: 'Failed to delete history item',
          errorDetails: undefined
        }
      }
    })

    ipcMain.handle(IpcChannels.CLEAR_HISTORY, async (event): Promise<ClearHistoryResponse> => {
      requireTrustedRenderer(this.windowManager, event)
      try {
        logger.info('clear-requested')
        await this.historyService.clearHistory()
        return { status: 'success' }
      } catch {
        console.error('Main: History clear failed')
        return {
          status: 'error',
          code: 'HISTORY_CLEAR_FAILED',
          message: 'Failed to clear history',
          errorDetails: undefined
        }
      }
    })
  }

  /**
   * Unregister all data-related IPC handlers
   */
  public dispose(): void {
    ipcMain.removeListener(IpcChannels.AUTOSAVE_HISTORY_ITEM, this.handleAutosaveHistoryItem)
    this.autosaves.dispose()

    ipcMain.removeHandler(IpcChannels.GET_ALL_HISTORY)
    ipcMain.removeHandler(IpcChannels.SAVE_HISTORY_ITEM)
    ipcMain.removeHandler(IpcChannels.UPDATE_HISTORY_ITEM)
    ipcMain.removeHandler(IpcChannels.GET_HISTORY_ITEM)
    ipcMain.removeHandler(IpcChannels.DELETE_HISTORY_ITEM)
    ipcMain.removeHandler(IpcChannels.CLEAR_HISTORY)
  }

  /**
   * Accept every Review edit in the main process, where it survives the Review
   * window closing. Rapid changes are collapsed to the newest value per item.
   */
  private readonly handleAutosaveHistoryItem = (
    event: IpcMainEvent,
    id: unknown,
    editedText: unknown,
    editorState: unknown,
    formattedText: unknown,
    flush: unknown
  ): void => {
    try {
      requireTrustedRenderer(this.windowManager, event)
    } catch {
      return
    }
    if (
      typeof id !== 'string' ||
      !isBoundedIdentifier(id) ||
      !isHistoryText(editedText) ||
      !isHistoryText(editorState) ||
      !isHistoryText(formattedText) ||
      typeof flush !== 'boolean'
    ) {
      console.warn('Main: Ignored malformed history autosave payload')
      return
    }

    this.autosaves.enqueue(id, { text: editedText, editorState, formattedText }, flush === true)
  }
}
