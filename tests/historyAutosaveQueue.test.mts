import assert from 'node:assert/strict'
import test from 'node:test'

import {
  HistoryAutosaveQueue,
  type HistoryAutosaveTarget
} from '../src/main/features/history/HistoryAutosaveQueue.ts'

const tick = async (): Promise<void> => await new Promise((resolve) => setImmediate(resolve))

test('autosave queue collapses rapid edits and preserves editor/formatted consistency', async () => {
  const writes: Array<[string, string, string, string]> = []
  const target: HistoryAutosaveTarget = {
    update: async (id, text, editorState, formattedText) => {
      writes.push([id, text, editorState, formattedText])
      return { item: { id }, changed: true }
    },
    notifyChanged: () => undefined,
    notifyMissing: () => undefined,
    notifyFailure: () => undefined
  }
  const queue = new HistoryAutosaveQueue(target)

  queue.enqueue('entry', { text: 'first', editorState: 'first-state', formattedText: '*first*' })
  queue.enqueue(
    'entry',
    { text: 'latest', editorState: 'latest-state', formattedText: '*latest*' },
    true
  )
  await tick()

  assert.deepEqual(writes, [['entry', 'latest', 'latest-state', '*latest*']])
})

test('autosave queue serializes an older in-flight write before the newer write', async () => {
  const writes: string[] = []
  let releaseFirst: (() => void) | undefined
  const target: HistoryAutosaveTarget = {
    update: async (_id, text) => {
      writes.push(`start:${text}`)
      if (text === 'old') await new Promise<void>((resolve) => (releaseFirst = resolve))
      writes.push(`finish:${text}`)
      return { item: { text }, changed: true }
    },
    notifyChanged: () => undefined,
    notifyMissing: () => undefined,
    notifyFailure: () => undefined
  }
  const queue = new HistoryAutosaveQueue(target)

  queue.enqueue('entry', { text: 'old', editorState: 'old', formattedText: 'old' }, true)
  await tick()
  queue.enqueue('entry', { text: 'new', editorState: 'new', formattedText: 'new' }, true)
  await tick()
  assert.deepEqual(writes, ['start:old'])

  releaseFirst?.()
  await tick()
  await tick()
  assert.deepEqual(writes, ['start:old', 'finish:old', 'start:new', 'finish:new'])
})

test('autosave queue reports missing records without emitting a changed notification', async () => {
  let missingId: string | undefined
  let changed = 0
  const queue = new HistoryAutosaveQueue({
    update: async () => ({ item: null, changed: false }),
    notifyChanged: () => changed++,
    notifyMissing: (id) => (missingId = id),
    notifyFailure: () => undefined
  })

  queue.enqueue('missing', { text: 'text', editorState: 'state', formattedText: 'text' }, true)
  await tick()
  assert.equal(missingId, 'missing')
  assert.equal(changed, 0)
})
