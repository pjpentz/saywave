import assert from 'node:assert/strict'
import test from 'node:test'

import { HistoryService } from '../src/main/features/history/HistoryService.ts'
import type { HistoryItem } from '../src/common/types/history.ts'
import type { IHistoryRepository } from '../src/main/features/history/HistoryRepository.ts'
import { MAX_HISTORY_TEXT_LENGTH } from '../src/common/rendererPayloadValidation.ts'

function createRepository(initialItem: HistoryItem): {
  repository: IHistoryRepository
  getStoredItem: () => HistoryItem | null
  getSaveCount: () => number
} {
  let storedItem: HistoryItem | null = structuredClone(initialItem)
  let saveCount = 0

  return {
    repository: {
      async getAllHistoryItems() {
        return storedItem ? [structuredClone(storedItem)] : []
      },
      async getHistoryById(id) {
        return storedItem?.id === id ? structuredClone(storedItem) : null
      },
      async saveHistoryItem(item) {
        saveCount += 1
        storedItem = structuredClone(item)
      },
      async updateHistoryItemIfExists(item) {
        if (storedItem?.id !== item.id) return false
        saveCount += 1
        storedItem = structuredClone(item)
        return true
      },
      async deleteHistoryItem(id) {
        if (storedItem?.id !== id) return false
        storedItem = null
        return true
      },
      async clearHistory() {
        storedItem = null
      }
    },
    getStoredItem: () => storedItem,
    getSaveCount: () => saveCount
  }
}

const formattedItem = {
  id: 'history-1',
  text: 'Old text',
  timestamp: 1,
  originalText: 'Original text',
  editCount: 2,
  editorState: '{"root":{"old":true}}',
  formattedText: '**Old text**'
}

test('duplicate autosaves do not write or report a history change', async () => {
  const fake = createRepository(formattedItem)
  const service = new HistoryService(fake.repository)

  const result = await service.updateHistoryItemWithResult(
    formattedItem.id,
    formattedItem.text,
    formattedItem.editorState,
    formattedItem.formattedText
  )

  assert.equal(result.changed, false)
  assert.deepEqual(result.item, formattedItem)
  assert.equal(fake.getSaveCount(), 0)
})

test('text-only updates invalidate rich content for the previous text', async () => {
  const fake = createRepository(formattedItem)
  const service = new HistoryService(fake.repository)

  const result = await service.updateHistoryItemWithResult(formattedItem.id, 'New text')

  assert.equal(result.changed, true)
  assert.equal(result.item?.text, 'New text')
  assert.equal(result.item?.editorState, undefined)
  assert.equal(result.item?.formattedText, undefined)
  assert.equal(result.item?.editCount, 3)
  assert.equal(fake.getStoredItem()?.editorState, undefined)
  assert.equal(fake.getStoredItem()?.formattedText, undefined)
  assert.equal(fake.getSaveCount(), 1)
})

test('format-only autosaves persist even when plain text is unchanged', async () => {
  const fake = createRepository(formattedItem)
  const service = new HistoryService(fake.repository)
  const nextEditorState = '{"root":{"new":true}}'

  const result = await service.updateHistoryItemWithResult(
    formattedItem.id,
    formattedItem.text,
    nextEditorState,
    '_Old text_'
  )

  assert.equal(result.changed, true)
  assert.equal(result.item?.editorState, nextEditorState)
  assert.equal(result.item?.formattedText, '_Old text_')
  assert.equal(result.item?.editCount, 3)
  assert.equal(fake.getSaveCount(), 1)
})

test('an update read before deletion cannot recreate the deleted item', async () => {
  let conditionalUpdates = 0
  const repository: IHistoryRepository = {
    async getAllHistoryItems() {
      return []
    },
    async getHistoryById() {
      return structuredClone(formattedItem)
    },
    async saveHistoryItem() {
      assert.fail('updates must not use the unconditional save path')
    },
    async updateHistoryItemIfExists() {
      conditionalUpdates += 1
      // Simulate Delete committing after the service's read but before this
      // serialized conditional mutation reaches the repository.
      return false
    },
    async deleteHistoryItem() {
      return true
    },
    async clearHistory() {
      return undefined
    }
  }
  const service = new HistoryService(repository)

  const result = await service.updateHistoryItemWithResult(formattedItem.id, 'stale autosave')

  assert.deepEqual(result, { item: null, changed: false })
  assert.equal(conditionalUpdates, 1)
})

test('history service enforces the shared text limit for additions and edits', async () => {
  const fake = createRepository(formattedItem)
  const service = new HistoryService(fake.repository)
  const exactLimit = 'a'.repeat(MAX_HISTORY_TEXT_LENGTH)

  assert.equal((await service.addHistoryItem(exactLimit)).text, exactLimit)
  await assert.rejects(service.addHistoryItem(`${exactLimit}a`), /History text is not valid/)
  await assert.rejects(
    service.updateHistoryItemWithResult(formattedItem.id, `${exactLimit}a`),
    /History text is not valid/
  )
  assert.equal(fake.getStoredItem()?.text, exactLimit)

  const richFake = createRepository(formattedItem)
  const richService = new HistoryService(richFake.repository)
  const richResult = await richService.updateHistoryItemWithResult(
    formattedItem.id,
    formattedItem.text,
    exactLimit,
    exactLimit
  )
  assert.equal(richResult.item?.editorState, exactLimit)
  assert.equal(richResult.item?.formattedText, exactLimit)
  await assert.rejects(
    richService.updateHistoryItemWithResult(formattedItem.id, formattedItem.text, `${exactLimit}a`),
    /History text is not valid/
  )
  await assert.rejects(
    richService.updateHistoryItemWithResult(
      formattedItem.id,
      formattedItem.text,
      undefined,
      `${exactLimit}a`
    ),
    /History text is not valid/
  )
})
