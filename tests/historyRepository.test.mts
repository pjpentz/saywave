import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import test from 'node:test'

import type { HistoryItem } from '../src/common/types/history.ts'
import {
  LocalHistoryRepository,
  type HistoryFileSystem,
  type HistoryRepositoryPaths,
  type HistoryStore
} from '../src/main/features/history/HistoryRepository.ts'
import { HistoryService } from '../src/main/features/history/HistoryService.ts'
import { MAX_HISTORY_TEXT_LENGTH } from '../src/common/rendererPayloadValidation.ts'

const paths: HistoryRepositoryPaths = {
  legacyFile: '/deterministic-history-test/history.json',
  entriesDirectory: '/deterministic-history-test/history-entries',
  indexDirectory: '/deterministic-history-test/history-index',
  journalFile: '/deterministic-history-test/history-operation.json',
  migrationMarkerFile: '/deterministic-history-test/history-migration-v2.json'
}

interface UnlinkPause {
  entered: Promise<void>
  release(): void
}

interface PendingUnlinkPause extends UnlinkPause {
  releaseEntered(): void
  releasePromise: Promise<void>
}

class MemoryHistoryFileSystem implements HistoryFileSystem {
  public readonly reads: string[] = []
  public readonly writes: string[] = []
  public readonly renames: Array<[string, string]> = []
  public readonly unlinks: string[] = []
  private readonly files = new Map<string, string>()
  private failWritePrefix: string | undefined
  private failUnlinkPrefix: string | undefined
  private nextUnlinkPause: PendingUnlinkPause | undefined

  async mkdir(): Promise<string | undefined> {
    return undefined
  }

  async readFile(path: string): Promise<string> {
    this.reads.push(path)
    const value = this.files.get(path)
    if (value === undefined) throw missingFileError()
    return value
  }

  async readdir(directory: string): Promise<string[]> {
    const prefix = `${directory}/`
    return [...this.files.keys()]
      .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
      .map((path) => path.slice(prefix.length))
  }

  async writeFile(path: string, contents: string): Promise<void> {
    this.writes.push(path)
    if (this.failWritePrefix && path.startsWith(this.failWritePrefix)) {
      this.failWritePrefix = undefined
      throw new Error('simulated crash during write')
    }
    this.files.set(path, contents)
  }

  async rename(from: string, to: string): Promise<void> {
    this.renames.push([from, to])
    const contents = this.files.get(from)
    if (contents === undefined) throw missingFileError()
    this.files.set(to, contents)
    this.files.delete(from)
  }

  async unlink(path: string): Promise<void> {
    this.unlinks.push(path)
    const pause = this.nextUnlinkPause
    if (pause) {
      this.nextUnlinkPause = undefined
      pause.releaseEntered()
      await pause.releasePromise
    }
    if (this.failUnlinkPrefix && path.startsWith(this.failUnlinkPrefix)) {
      this.failUnlinkPrefix = undefined
      throw new Error('simulated crash during unlink')
    }
    if (!this.files.delete(path)) throw missingFileError()
  }

  public failNextWriteMatching(prefix: string): void {
    this.failWritePrefix = prefix
  }

  public failNextUnlinkMatching(prefix: string): void {
    this.failUnlinkPrefix = prefix
  }

  public pauseNextUnlink(): UnlinkPause {
    let releaseEntered!: () => void
    let release!: () => void
    const entered = new Promise<void>((resolve) => {
      releaseEntered = resolve
    })
    const releasePromise = new Promise<void>((resolve) => {
      release = resolve
    })
    const pause: PendingUnlinkPause = { entered, release, releaseEntered, releasePromise }
    this.nextUnlinkPause = pause
    return pause
  }

  public resetOperations(): void {
    this.reads.length = 0
    this.writes.length = 0
    this.renames.length = 0
    this.unlinks.length = 0
  }

  public seed(path: string, contents: string): void {
    this.files.set(path, contents)
  }

  public contents(path: string): string | undefined {
    return this.files.get(path)
  }

  public allContents(): string[] {
    return [...this.files.values()]
  }
}

function missingFileError(): Error & { code: string } {
  return Object.assign(new Error('missing file'), { code: 'ENOENT' })
}

function createLegacyStore(items: HistoryItem[]): HistoryStore {
  const snapshot = structuredClone(items)
  return {
    get: () => structuredClone(snapshot),
    set: () => assert.fail('legacy data must not be rewritten'),
    store: { historyItems: structuredClone(snapshot) }
  }
}

function createRepository(
  fileSystem: MemoryHistoryFileSystem,
  legacyItems: HistoryItem[] = []
): LocalHistoryRepository {
  return new LocalHistoryRepository({
    fileSystem,
    paths,
    storeFactory: async () => createLegacyStore(legacyItems)
  })
}

function entryPath(id: string): string {
  return join(paths.entriesDirectory, `${hashId(id)}.json`)
}

function indexPath(id: string): string {
  return join(paths.indexDirectory, `${hashId(id)}.json`)
}

function hashId(id: string): string {
  return createHash('sha256').update(id).digest('hex')
}

test('repository rejects malformed and oversized persisted history documents', async () => {
  const malformedFileSystem = new MemoryHistoryFileSystem()
  const malformedRepository = createRepository(malformedFileSystem)
  malformedFileSystem.seed(
    entryPath('malformed'),
    JSON.stringify({ id: 'malformed', text: 42, timestamp: 1 })
  )
  assert.equal(await malformedRepository.getHistoryById('malformed'), null)

  const oversizedFileSystem = new MemoryHistoryFileSystem()
  const oversizedRepository = createRepository(oversizedFileSystem)
  oversizedFileSystem.seed(
    entryPath('oversized'),
    JSON.stringify({
      id: 'oversized',
      text: 'x'.repeat(MAX_HISTORY_TEXT_LENGTH + 1),
      timestamp: 1
    })
  )
  assert.equal(await oversizedRepository.getHistoryById('oversized'), null)

  const exactFileSystem = new MemoryHistoryFileSystem()
  const exactRepository = createRepository(exactFileSystem)
  exactFileSystem.seed(
    entryPath('exact'),
    JSON.stringify({
      id: 'exact',
      text: 'x'.repeat(MAX_HISTORY_TEXT_LENGTH),
      timestamp: 1
    })
  )
  assert.equal(
    (await exactRepository.getHistoryById('exact'))?.text.length,
    MAX_HISTORY_TEXT_LENGTH
  )
})

test('autosaving one existing entry has bounded I/O at 1,000 entries and no peer document reads', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await Promise.all(
    Array.from({ length: 1000 }, (_, index) =>
      repository.saveHistoryItem({ id: `item-${index}`, text: `text-${index}`, timestamp: index })
    )
  )
  fileSystem.resetOperations()

  assert.equal(
    await repository.updateHistoryItemIfExists({
      id: 'item-500',
      text: 'updated text',
      timestamp: 500
    }),
    true
  )

  assert.deepEqual(fileSystem.reads, [])
  assert.equal(fileSystem.writes.length, 3)
  assert.equal(fileSystem.renames.length, 3)
  assert.equal(
    fileSystem.writes.filter((path) => path.startsWith(paths.entriesDirectory)).length,
    1
  )
  assert.equal(fileSystem.writes.filter((path) => path.startsWith(paths.indexDirectory)).length, 1)
  assert.equal(fileSystem.writes.filter((path) => path.startsWith(paths.journalFile)).length, 1)
})

test('list reload reads only index shards and preserves the current edited preview across restart', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.saveHistoryItem({ id: 'entry', text: 'original preview', timestamp: 1 })
  await repository.saveHistoryItem({ id: 'entry', text: 'edited preview', timestamp: 1 })
  fileSystem.resetOperations()
  const restarted = createRepository(fileSystem)

  assert.deepEqual(await restarted.getAllHistoryItems(), [
    { id: 'entry', text: 'edited preview', timestamp: 1 }
  ])
  assert.ok(fileSystem.reads.every((path) => !path.startsWith(paths.entriesDirectory)))
  assert.ok(fileSystem.reads.includes(indexPath('entry')))
  assert.deepEqual(await restarted.getHistoryById('entry'), {
    id: 'entry',
    text: 'edited preview',
    timestamp: 1
  })
})

test('migration preserves allowlisted rich fields and ignores every legacy metadata shape', async () => {
  const legacyItems = [
    {
      id: 'first',
      text: 'first text',
      timestamp: 10,
      source: 'transcription',
      metadata: 'legacy-string',
      unknownTopLevel: 'discard me',
      originalText: 'first original',
      lastEditedAt: 11,
      editCount: 1,
      editorState: '{"root":"first"}',
      formattedText: '**first text**'
    },
    {
      id: 'second',
      text: 'second text',
      timestamp: 20,
      source: 'overlay',
      metadata: ['legacy', 'array'],
      originalText: 'second original',
      lastEditedAt: 21,
      editCount: 2,
      editorState: '{"root":"second"}',
      formattedText: '_second text_'
    },
    {
      id: 'third',
      text: 'third text',
      timestamp: 30,
      metadata: { nested: { payload: 'x'.repeat(MAX_HISTORY_TEXT_LENGTH + 1) } }
    }
  ]
  const fileSystem = new MemoryHistoryFileSystem()
  const legacyFixture = JSON.stringify({ historyItems: legacyItems })
  fileSystem.seed(paths.legacyFile, legacyFixture)
  const repository = new LocalHistoryRepository({ fileSystem, paths })

  await repository.getAllHistoryItems()

  assert.equal(fileSystem.contents(paths.legacyFile), legacyFixture)
  assert.deepEqual(await repository.getHistoryById('first'), {
    id: 'first',
    text: 'first text',
    timestamp: 10,
    source: 'transcription',
    originalText: 'first original',
    lastEditedAt: 11,
    editCount: 1,
    editorState: '{"root":"first"}',
    formattedText: '**first text**'
  })
  assert.deepEqual(await repository.getHistoryById('second'), {
    id: 'second',
    text: 'second text',
    timestamp: 20,
    source: 'overlay',
    originalText: 'second original',
    lastEditedAt: 21,
    editCount: 2,
    editorState: '{"root":"second"}',
    formattedText: '_second text_'
  })
  assert.deepEqual(await repository.getHistoryById('third'), {
    id: 'third',
    text: 'third text',
    timestamp: 30
  })
})

test('restarts complete an interrupted add after every journal commit gap', async () => {
  const gaps: Array<{ name: string; fail: (fs: MemoryHistoryFileSystem) => void }> = [
    { name: 'before entry commit', fail: (fs) => fs.failNextWriteMatching(paths.entriesDirectory) },
    { name: 'before index commit', fail: (fs) => fs.failNextWriteMatching(paths.indexDirectory) },
    { name: 'before journal cleanup', fail: (fs) => fs.failNextUnlinkMatching(paths.journalFile) }
  ]

  for (const gap of gaps) {
    const fileSystem = new MemoryHistoryFileSystem()
    const repository = createRepository(fileSystem)
    await repository.getAllHistoryItems()
    gap.fail(fileSystem)
    await assert.rejects(
      repository.saveHistoryItem({ id: 'entry', text: 'recovered value', timestamp: 1 }),
      /simulated crash/
    )

    const restarted = createRepository(fileSystem)
    assert.deepEqual(await restarted.getHistoryById('entry'), {
      id: 'entry',
      text: 'recovered value',
      timestamp: 1
    })
    assert.deepEqual(await restarted.getAllHistoryItems(), [
      { id: 'entry', text: 'recovered value', timestamp: 1 }
    ])
    assert.equal(fileSystem.contents(paths.journalFile), undefined, gap.name)
  }
})

test('restart removes a private journal temporary file without inventing a history entry', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const strandedJournalTemporary = `${paths.journalFile}.crash.tmp`
  fileSystem.seed(
    strandedJournalTemporary,
    JSON.stringify({
      version: 1,
      operation: 'upsert',
      item: { id: 'entry', text: 'private uncommitted body', timestamp: 1 }
    })
  )

  const repository = createRepository(fileSystem)

  assert.deepEqual(await repository.getAllHistoryItems(), [])
  assert.equal(await repository.getHistoryById('entry'), null)
  assert.equal(fileSystem.contents(strandedJournalTemporary), undefined)
  assert.ok(
    !fileSystem.allContents().some((contents) => contents.includes('private uncommitted body'))
  )
})

test('a successful save reconciles a failed prior upsert instead of hiding it', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.getAllHistoryItems()
  fileSystem.failNextWriteMatching(paths.indexDirectory)

  await assert.rejects(
    repository.saveHistoryItem({ id: 'first', text: 'first value', timestamp: 1 }),
    /simulated crash/
  )
  await repository.saveHistoryItem({ id: 'second', text: 'second value', timestamp: 2 })

  assert.deepEqual(await repository.getAllHistoryItems(), [
    { id: 'second', text: 'second value', timestamp: 2 },
    { id: 'first', text: 'first value', timestamp: 1 }
  ])
  assert.deepEqual(await repository.getHistoryById('first'), {
    id: 'first',
    text: 'first value',
    timestamp: 1
  })
})

test('a successful save reconciles failed delete and clear operations before proceeding', async () => {
  for (const operation of ['delete', 'clear'] as const) {
    const fileSystem = new MemoryHistoryFileSystem()
    const repository = createRepository(fileSystem)
    await repository.saveHistoryItem({ id: 'private', text: 'private body', timestamp: 1 })
    fileSystem.failNextUnlinkMatching(entryPath('private'))

    if (operation === 'delete') {
      await assert.rejects(repository.deleteHistoryItem('private'), /simulated crash/)
    } else {
      await assert.rejects(repository.clearHistory(), /simulated crash/)
    }
    await repository.saveHistoryItem({ id: 'later', text: 'later body', timestamp: 2 })

    assert.equal(await repository.getHistoryById('private'), null, operation)
    assert.deepEqual(await repository.getAllHistoryItems(), [
      { id: 'later', text: 'later body', timestamp: 2 }
    ])
    assert.ok(
      !fileSystem.allContents().some((contents) => contents.includes('private body')),
      operation
    )
  }
})

test('queued reads share recovery ordering and cannot erase a later failed save journal', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.getAllHistoryItems()
  fileSystem.failNextWriteMatching(paths.indexDirectory)
  await assert.rejects(
    repository.saveHistoryItem({ id: 'first', text: 'first value', timestamp: 1 }),
    /simulated crash/
  )

  const pause = fileSystem.pauseNextUnlink()
  const firstRead = repository.getAllHistoryItems()
  await pause.entered
  fileSystem.failNextWriteMatching(paths.indexDirectory)
  const laterSave = repository.saveHistoryItem({ id: 'second', text: 'second value', timestamp: 2 })
  const secondRead = repository.getHistoryById('first')
  pause.release()

  await firstRead
  await assert.rejects(laterSave, /simulated crash/)
  assert.deepEqual(await secondRead, { id: 'first', text: 'first value', timestamp: 1 })
  assert.deepEqual(await repository.getAllHistoryItems(), [
    { id: 'second', text: 'second value', timestamp: 2 },
    { id: 'first', text: 'first value', timestamp: 1 }
  ])
})

test('restart recovery after interrupted delete or clear leaves no private entry orphan', async () => {
  for (const operation of ['delete', 'clear'] as const) {
    const fileSystem = new MemoryHistoryFileSystem()
    const repository = createRepository(fileSystem)
    await repository.saveHistoryItem({ id: 'entry', text: 'private body', timestamp: 1 })
    fileSystem.failNextUnlinkMatching(entryPath('entry'))

    if (operation === 'delete') {
      await assert.rejects(repository.deleteHistoryItem('entry'), /simulated crash/)
    } else {
      await assert.rejects(repository.clearHistory(), /simulated crash/)
    }

    const restarted = createRepository(fileSystem)
    assert.equal(await restarted.getHistoryById('entry'), null, operation)
    assert.deepEqual(await restarted.getAllHistoryItems(), [], operation)
    assert.ok(
      !fileSystem.allContents().some((contents) => contents.includes('private body')),
      operation
    )
  }
})

test('a save queued after deletion wins without a missing or orphaned entry', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.saveHistoryItem({ id: 'entry', text: 'first version', timestamp: 1 })
  const pause = fileSystem.pauseNextUnlink()
  const deletion = repository.deleteHistoryItem('entry')
  await pause.entered
  const laterSave = repository.saveHistoryItem({ id: 'entry', text: 'later version', timestamp: 2 })
  pause.release()
  await Promise.all([deletion, laterSave])

  assert.deepEqual(await repository.getHistoryById('entry'), {
    id: 'entry',
    text: 'later version',
    timestamp: 2
  })
  assert.deepEqual(await repository.getAllHistoryItems(), [
    { id: 'entry', text: 'later version', timestamp: 2 }
  ])
})

test('a save queued after clear wins without a missing or orphaned entry', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.saveHistoryItem({ id: 'entry', text: 'first version', timestamp: 1 })
  const pause = fileSystem.pauseNextUnlink()
  const clear = repository.clearHistory()
  await pause.entered
  const laterSave = repository.saveHistoryItem({ id: 'entry', text: 'later version', timestamp: 2 })
  pause.release()
  await Promise.all([clear, laterSave])

  assert.deepEqual(await repository.getHistoryById('entry'), {
    id: 'entry',
    text: 'later version',
    timestamp: 2
  })
  assert.deepEqual(await repository.getAllHistoryItems(), [
    { id: 'entry', text: 'later version', timestamp: 2 }
  ])
})

test('a stale conditional autosave queued after deletion cannot resurrect the entry', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.saveHistoryItem({ id: 'entry', text: 'first version', timestamp: 1 })
  const staleItem = await repository.getHistoryById('entry')
  assert.ok(staleItem)
  const pause = fileSystem.pauseNextUnlink()
  const deletion = repository.deleteHistoryItem('entry')
  await pause.entered
  const staleAutosave = repository.updateHistoryItemIfExists({
    ...staleItem,
    text: 'stale autosave'
  })
  pause.release()

  assert.equal(await deletion, true)
  assert.equal(await staleAutosave, false)
  assert.equal(await repository.getHistoryById('entry'), null)
  assert.deepEqual(await repository.getAllHistoryItems(), [])
  assert.ok(!fileSystem.allContents().some((contents) => contents.includes('stale autosave')))
})

test('a stale conditional autosave queued after clear cannot resurrect the entry', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem)
  await repository.saveHistoryItem({ id: 'entry', text: 'first version', timestamp: 1 })
  const staleItem = await repository.getHistoryById('entry')
  assert.ok(staleItem)
  const pause = fileSystem.pauseNextUnlink()
  const clear = repository.clearHistory()
  await pause.entered
  const staleAutosave = repository.updateHistoryItemIfExists({
    ...staleItem,
    text: 'stale autosave'
  })
  pause.release()

  await clear
  assert.equal(await staleAutosave, false)
  assert.equal(await repository.getHistoryById('entry'), null)
  assert.deepEqual(await repository.getAllHistoryItems(), [])
  assert.ok(!fileSystem.allContents().some((contents) => contents.includes('stale autosave')))
})

test('malformed legacy text is rejected instead of being normalized into a trusted record', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const repository = createRepository(fileSystem, [
    { id: 'nested', text: { text: 'recovered' }, timestamp: 2 } as never
  ])

  assert.equal(await repository.getHistoryById('nested'), null)
})

test('history IDs remain unique under a fixed clock and rich content survives restart', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const ids = ['first-id', 'second-id']
  const service = new HistoryService(
    createRepository(fileSystem),
    { now: () => 100 },
    { create: () => ids.shift()! }
  )
  const first = await service.addHistoryItem('original')
  const second = await service.addHistoryItem('second')
  assert.notEqual(first.id, second.id)

  await service.updateHistoryItem(first.id, 'edited', '{"editor":true}', '**edited**')
  assert.deepEqual(await createRepository(fileSystem).getHistoryById(first.id), {
    id: 'first-id',
    text: 'edited',
    timestamp: 100,
    source: 'transcription',
    originalText: 'original',
    editCount: 1,
    lastEditedAt: 100,
    editorState: '{"editor":true}',
    formattedText: '**edited**'
  })
})

test('the latest history item is the newest dictation in full, even after an older one is edited', async () => {
  const fileSystem = new MemoryHistoryFileSystem()
  const times = [100, 200, 300]
  const service = new HistoryService(createRepository(fileSystem), { now: () => times.shift()! })
  assert.equal(await service.getLatestHistoryItem(), null)

  const older = await service.addHistoryItem('older dictation')
  // Longer than the index preview, so a list-only read would return truncated text.
  const newestText = 'newest dictation '.repeat(40).trim()
  const newest = await service.addHistoryItem(newestText)
  await service.updateHistoryItem(older.id, 'older dictation, edited later')

  const latest = await service.getLatestHistoryItem()
  assert.equal(latest?.id, newest.id)
  assert.equal(latest?.text, newestText)
})
