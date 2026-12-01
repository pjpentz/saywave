import type { HistoryItem } from '../../../common/types/history'
import { randomUUID } from 'crypto'
import { isHistoryText } from '../../../common/rendererPayloadValidation'
import type { IHistoryRepository } from './HistoryRepository'

export interface HistoryUpdateResult {
  item: HistoryItem | null
  changed: boolean
}

export interface HistoryServiceClock {
  now(): number
}

export interface HistoryIdGenerator {
  create(): string
}

const systemClock: HistoryServiceClock = { now: () => Date.now() }
const uuidGenerator: HistoryIdGenerator = { create: () => randomUUID() }

/**
 * Service for managing history items
 */
export class HistoryService {
  private readonly historyRepository: IHistoryRepository

  constructor(
    historyRepository: IHistoryRepository,
    private readonly clock: HistoryServiceClock = systemClock,
    private readonly idGenerator: HistoryIdGenerator = uuidGenerator
  ) {
    this.historyRepository = historyRepository
  }

  /**
   * Get all history items
   * @returns Array of history items
   */
  async getAllHistoryItems(): Promise<HistoryItem[]> {
    return await this.historyRepository.getAllHistoryItems()
  }

  /**
   * Add a new history item
   * @param text The transcribed text
   * @returns The created history item
   */
  async addHistoryItem(text: string): Promise<HistoryItem> {
    this.assertHistoryText(text)
    const item: HistoryItem = {
      id: this.idGenerator.create(),
      text,
      timestamp: this.clock.now(),
      source: 'transcription',
      originalText: text, // Store original text for edit tracking
      editCount: 0
    }
    await this.historyRepository.saveHistoryItem(item)
    return item
  }

  /**
   * Update an existing history item with edited text
   * @param id The ID of the item to update
   * @param editedText The new edited text
   * @returns The updated history item or null if not found
   */
  async updateHistoryItem(
    id: string,
    editedText: string,
    editorState?: string,
    formattedText?: string
  ): Promise<HistoryItem | null> {
    const result = await this.updateHistoryItemWithResult(
      id,
      editedText,
      editorState,
      formattedText
    )
    return result.item
  }

  /**
   * Update an item and report whether persistence was actually necessary.
   * Autosave uses this to avoid broadcasting expensive history refreshes for
   * duplicate close-time flushes.
   */
  async updateHistoryItemWithResult(
    id: string,
    editedText: string,
    editorState?: string,
    formattedText?: string
  ): Promise<HistoryUpdateResult> {
    this.assertHistoryText(editedText)
    if (editorState !== undefined) this.assertHistoryText(editorState)
    if (formattedText !== undefined) this.assertHistoryText(formattedText)
    const existingItem = await this.historyRepository.getHistoryById(id)
    if (!existingItem) {
      return { item: null, changed: false }
    }

    const textChanged = existingItem.text !== editedText
    // A text-only update cannot safely retain rich content representing the old
    // text. Autosave always supplies both rich representations explicitly.
    const nextEditorState =
      editorState !== undefined ? editorState : textChanged ? undefined : existingItem.editorState
    const nextFormattedText =
      formattedText !== undefined
        ? formattedText
        : textChanged
          ? undefined
          : existingItem.formattedText

    // Autosave may flush text that was already persisted. Treat that as a no-op so
    // closing the Review window does not inflate edit counts or timestamps.
    if (
      !textChanged &&
      existingItem.editorState === nextEditorState &&
      existingItem.formattedText === nextFormattedText
    ) {
      return { item: existingItem, changed: false }
    }

    // Preserve original text if this is the first edit
    const originalText = existingItem.originalText || existingItem.text

    const updatedItem: HistoryItem = {
      ...existingItem,
      text: editedText,
      originalText,
      lastEditedAt: this.clock.now(),
      editCount: (existingItem.editCount || 0) + 1,
      editorState: nextEditorState,
      formattedText: nextFormattedText
    }

    // Avoid persisting explicit undefined values and make the invalidated state
    // unambiguous to repository implementations other than electron-store.
    if (nextEditorState === undefined) delete updatedItem.editorState
    if (nextFormattedText === undefined) delete updatedItem.formattedText

    const updated = await this.historyRepository.updateHistoryItemIfExists(updatedItem)
    if (!updated) return { item: null, changed: false }
    return { item: updatedItem, changed: true }
  }

  /**
   * Get a history item by ID
   * @param id The ID of the item to retrieve
   * @returns The history item or null if not found
   */
  async getHistoryItem(id: string): Promise<HistoryItem | null> {
    return await this.historyRepository.getHistoryById(id)
  }

  /**
   * The most recently created dictation, in full. "Latest" follows creation time, so editing an
   * older entry never makes it the latest. The list carries only index previews, so the winning
   * entry is re-read to return its complete text.
   * @returns The newest history item, or null when history is empty
   */
  async getLatestHistoryItem(): Promise<HistoryItem | null> {
    const items = await this.historyRepository.getAllHistoryItems()
    let latest: HistoryItem | undefined
    for (const item of items) {
      if (!latest || item.timestamp > latest.timestamp) latest = item
    }
    return latest ? await this.historyRepository.getHistoryById(latest.id) : null
  }

  /**
   * Delete a history item
   * @param id The ID of the item to delete
   * @returns true if deleted, false if not found
   */
  async deleteHistoryItem(id: string): Promise<boolean> {
    return await this.historyRepository.deleteHistoryItem(id)
  }

  /**
   * Clear all history items
   */
  async clearHistory(): Promise<void> {
    await this.historyRepository.clearHistory()
  }

  /** Keep non-IPC callers on the same finite history contract as renderer requests. */
  private assertHistoryText(text: unknown): asserts text is string {
    if (!isHistoryText(text)) throw new Error('History text is not valid.')
  }
}
