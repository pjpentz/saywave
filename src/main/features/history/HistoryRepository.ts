import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isBoundedIdentifier, isHistoryText } from '../../../common/rendererPayloadValidation'
import type { HistoryItem } from '../../../common/types/history'

/** Interface for history repository operations. */
export interface IHistoryRepository {
  getAllHistoryItems(): Promise<HistoryItem[]>
  getHistoryById(id: string): Promise<HistoryItem | null>
  saveHistoryItem(item: HistoryItem): Promise<void>
  updateHistoryItemIfExists(item: HistoryItem): Promise<boolean>
  deleteHistoryItem(id: string): Promise<boolean>
  clearHistory(): Promise<void>
}

/** Legacy electron-store shape, retained solely for migration tests. */
export type HistoryStore = {
  get<K extends 'historyItems'>(key: K): HistoryItem[]
  set<K extends 'historyItems'>(key: K, value: HistoryItem[]): void
  store: { historyItems: HistoryItem[] }
  path?: string
}

export type HistoryStoreFactory = () => Promise<HistoryStore>

export interface HistoryFileSystem {
  mkdir(path: string, options: { recursive: true }): Promise<string | undefined>
  readFile(path: string, encoding: 'utf8'): Promise<string>
  readdir(path: string): Promise<string[]>
  writeFile(path: string, data: string, encoding: 'utf8'): Promise<void>
  rename(from: string, to: string): Promise<void>
  unlink(path: string): Promise<void>
}

export interface HistoryRepositoryPaths {
  legacyFile: string
  entriesDirectory: string
  indexDirectory: string
  journalFile: string
  migrationMarkerFile: string
}

export interface HistoryRepositoryOptions {
  fileSystem?: HistoryFileSystem
  paths?: HistoryRepositoryPaths
  storeFactory?: HistoryStoreFactory
}

interface HistoryIndexEntry {
  id: string
  timestamp: number
  preview: string
}

interface UpsertJournal {
  version: 1
  operation: 'upsert'
  item: HistoryItem
}

interface DeleteJournal {
  version: 1
  operation: 'delete'
  ids: string[]
}

interface ClearJournal {
  version: 1
  operation: 'clear'
}

type HistoryJournal = UpsertJournal | DeleteJournal | ClearJournal

const systemFileSystem: HistoryFileSystem = { mkdir, readFile, readdir, writeFile, rename, unlink }
const previewLength = 240

/**
 * Stores full documents and small list-index shards separately. A journal
 * makes a document/index lifecycle operation restart-safe without rewriting
 * every list entry on each Review autosave.
 */
export class LocalHistoryRepository implements IHistoryRepository {
  private readonly fileSystem: HistoryFileSystem
  private readonly ready: Promise<void>
  private readonly index = new Map<string, HistoryIndexEntry>()
  private paths!: HistoryRepositoryPaths
  private mutations: Promise<void> = Promise.resolve()
  private recoveryRequired = false

  public constructor(options: HistoryRepositoryOptions | HistoryStoreFactory = {}) {
    const normalizedOptions = typeof options === 'function' ? { storeFactory: options } : options
    this.fileSystem = normalizedOptions.fileSystem ?? systemFileSystem
    this.ready = this.initialize(normalizedOptions).catch((error) => {
      console.error('LocalHistoryRepository: initialization failed')
      throw error
    })
  }

  private async initialize(options: HistoryRepositoryOptions): Promise<void> {
    this.paths = options.paths ?? this.defaultPaths()
    await this.fileSystem.mkdir(this.paths.entriesDirectory, { recursive: true })
    await this.fileSystem.mkdir(this.paths.indexDirectory, { recursive: true })
    await this.reconcileJournal()
    await this.removeAbandonedJournalTemporaryFiles()
    await this.migrateLegacyHistoryIfNeeded(options.storeFactory)
    await this.removeAbandonedTemporaryFiles(this.paths.entriesDirectory)
    await this.removeAbandonedTemporaryFiles(this.paths.indexDirectory)
    await this.loadIndex()
  }

  private defaultPaths(): HistoryRepositoryPaths {
    const profileDirectory = app.getPath('userData')
    const entriesDirectory = join(profileDirectory, 'history-entries')
    return {
      legacyFile: join(profileDirectory, 'history.json'),
      entriesDirectory,
      indexDirectory: join(profileDirectory, 'history-index'),
      journalFile: join(profileDirectory, 'history-operation.json'),
      migrationMarkerFile: join(profileDirectory, 'history-migration-v2.json')
    }
  }

  private async migrateLegacyHistoryIfNeeded(storeFactory?: HistoryStoreFactory): Promise<void> {
    if (await this.fileExists(this.paths.migrationMarkerFile)) return

    const legacyItems = await this.readLegacyHistory(storeFactory)
    for (const legacyItem of legacyItems) {
      const item = parseHistoryItem(legacyItem)
      if (!item) continue
      await this.writeItem(item)
      await this.writeIndexEntry(this.createIndexEntry(item))
    }
    await this.writeAtomically(this.paths.migrationMarkerFile, JSON.stringify({ version: 2 }))
  }

  private async readLegacyHistory(storeFactory?: HistoryStoreFactory): Promise<unknown[]> {
    if (storeFactory) return (await storeFactory()).get('historyItems')
    try {
      const legacy = JSON.parse(
        await this.fileSystem.readFile(this.paths.legacyFile, 'utf8')
      ) as unknown
      if (
        typeof legacy !== 'object' ||
        legacy === null ||
        !('historyItems' in legacy) ||
        !Array.isArray(legacy.historyItems)
      ) {
        throw new Error('LocalHistoryRepository: legacy history is invalid')
      }
      return legacy.historyItems
    } catch (error: unknown) {
      if (isMissingFile(error)) return []
      throw error
    }
  }

  private async reconcileJournal(): Promise<void> {
    const journal = await this.readJournal()
    if (!journal) return

    if (journal.operation === 'upsert') {
      await this.writeItem(journal.item)
      await this.writeIndexEntry(this.createIndexEntry(journal.item))
    } else if (journal.operation === 'delete') {
      for (const id of journal.ids) {
        await this.unlinkIfExists(this.entryPath(id))
        await this.unlinkIfExists(this.indexPath(id))
      }
    } else {
      for (const file of await this.fileSystem.readdir(this.paths.indexDirectory)) {
        await this.unlinkIfExists(join(this.paths.entriesDirectory, file))
        await this.unlinkIfExists(join(this.paths.indexDirectory, file))
      }
    }
    await this.unlinkIfExists(this.paths.journalFile)
  }

  private async loadIndex(): Promise<void> {
    this.index.clear()
    let files: string[]
    try {
      files = await this.fileSystem.readdir(this.paths.indexDirectory)
    } catch (error: unknown) {
      if (isMissingFile(error)) return
      throw error
    }
    for (const file of files) {
      if (!isIndexShardFile(file)) continue
      try {
        const entry = parseIndexEntry(
          await this.fileSystem.readFile(join(this.paths.indexDirectory, file), 'utf8')
        )
        this.index.set(entry.id, entry)
      } catch (error: unknown) {
        if (isMissingFile(error)) continue
        throw error
      }
    }
  }

  private async removeAbandonedTemporaryFiles(directory: string): Promise<void> {
    for (const file of await this.fileSystem.readdir(directory)) {
      if (!isIndexShardFile(file)) await this.unlinkIfExists(join(directory, file))
    }
  }

  private async removeAbandonedJournalTemporaryFiles(): Promise<void> {
    const journalDirectory = dirname(this.paths.journalFile)
    const temporaryPrefix = `${basename(this.paths.journalFile)}.`
    for (const file of await this.fileSystem.readdir(journalDirectory)) {
      if (file.startsWith(temporaryPrefix) && file.endsWith('.tmp')) {
        await this.unlinkIfExists(join(journalDirectory, file))
      }
    }
  }

  private async readJournal(): Promise<HistoryJournal | null> {
    try {
      return parseJournal(await this.fileSystem.readFile(this.paths.journalFile, 'utf8'))
    } catch (error: unknown) {
      if (isMissingFile(error)) return null
      throw error
    }
  }

  private async runMutation<T>(operation: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      await this.recoverIfNeeded()
      try {
        return await operation()
      } catch (error) {
        this.recoveryRequired = true
        throw error
      }
    }
    const result = this.mutations.then(run, run)
    this.mutations = result.then(
      () => undefined,
      () => undefined
    )
    return await result
  }

  private async runRead<T>(read: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      await this.recoverIfNeeded()
      return await read()
    }
    const result = this.mutations.then(run, run)
    this.mutations = result.then(
      () => undefined,
      () => undefined
    )
    return await result
  }

  private async recoverIfNeeded(): Promise<void> {
    if (!this.recoveryRequired) return
    await this.reconcileJournal()
    await this.removeAbandonedJournalTemporaryFiles()
    await this.removeAbandonedTemporaryFiles(this.paths.entriesDirectory)
    await this.removeAbandonedTemporaryFiles(this.paths.indexDirectory)
    await this.loadIndex()
    this.recoveryRequired = false
  }

  private async writeOperation(journal: HistoryJournal): Promise<void> {
    await this.writeAtomically(this.paths.journalFile, JSON.stringify(journal))
  }

  private async writeItem(item: HistoryItem): Promise<void> {
    await this.writeAtomically(this.entryPath(item.id), JSON.stringify(item))
  }

  private async writeIndexEntry(entry: HistoryIndexEntry): Promise<void> {
    await this.writeAtomically(this.indexPath(entry.id), JSON.stringify(entry))
  }

  private async commitUpsert(item: HistoryItem): Promise<void> {
    await this.writeOperation({ version: 1, operation: 'upsert', item })
    await this.writeItem(item)
    const indexEntry = this.createIndexEntry(item)
    await this.writeIndexEntry(indexEntry)
    await this.unlinkIfExists(this.paths.journalFile)
    this.index.set(item.id, indexEntry)
  }

  private async writeAtomically(path: string, contents: string): Promise<void> {
    const temporaryPath = `${path}.${randomUUID()}.tmp`
    try {
      await this.fileSystem.writeFile(temporaryPath, contents, 'utf8')
      await this.fileSystem.rename(temporaryPath, path)
    } catch (error) {
      try {
        await this.fileSystem.unlink(temporaryPath)
      } catch {
        // Readers ignore temporary files, so cleanup failure cannot expose data.
      }
      throw error
    }
  }

  private async unlinkIfExists(path: string): Promise<void> {
    try {
      await this.fileSystem.unlink(path)
    } catch (error: unknown) {
      if (!isMissingFile(error)) throw error
    }
  }

  private async fileExists(path: string): Promise<boolean> {
    try {
      await this.fileSystem.readFile(path, 'utf8')
      return true
    } catch (error: unknown) {
      if (isMissingFile(error)) return false
      throw error
    }
  }

  private entryPath(id: string): string {
    return join(this.paths.entriesDirectory, `${hashId(id)}.json`)
  }

  private indexPath(id: string): string {
    return join(this.paths.indexDirectory, `${hashId(id)}.json`)
  }

  private createIndexEntry(item: HistoryItem): HistoryIndexEntry {
    return { id: item.id, timestamp: item.timestamp, preview: previewFor(item.text) }
  }

  async getAllHistoryItems(): Promise<HistoryItem[]> {
    await this.ready
    return await this.runRead(async () =>
      [...this.index.values()]
        .sort((a, b) => b.timestamp - a.timestamp)
        .map(({ id, timestamp, preview }) => ({ id, timestamp, text: preview }))
    )
  }

  async getHistoryById(id: string): Promise<HistoryItem | null> {
    await this.ready
    return await this.runRead(async () => {
      try {
        const item = JSON.parse(
          await this.fileSystem.readFile(this.entryPath(id), 'utf8')
        ) as unknown
        return parseHistoryItem(item)
      } catch (error: unknown) {
        if (isMissingFile(error)) return null
        throw error
      }
    })
  }

  async saveHistoryItem(item: HistoryItem): Promise<void> {
    await this.ready
    const canonical = parseHistoryItem(item)
    if (!canonical) throw new Error('LocalHistoryRepository: invalid history item')
    await this.runMutation(async () => this.commitUpsert(canonical))
  }

  async updateHistoryItemIfExists(item: HistoryItem): Promise<boolean> {
    await this.ready
    const canonical = parseHistoryItem(item)
    if (!canonical) throw new Error('LocalHistoryRepository: invalid history item')
    return await this.runMutation(async () => {
      // The service builds an update from a prior read. Re-check membership
      // inside the serialized mutation so a delete or clear that committed in
      // between remains authoritative instead of being resurrected by autosave.
      if (!this.index.has(canonical.id)) return false
      await this.commitUpsert(canonical)
      return true
    })
  }

  async deleteHistoryItem(id: string): Promise<boolean> {
    await this.ready
    return await this.runMutation(async () => {
      if (!this.index.has(id)) return false
      await this.writeOperation({ version: 1, operation: 'delete', ids: [id] })
      await this.unlinkIfExists(this.entryPath(id))
      await this.unlinkIfExists(this.indexPath(id))
      await this.unlinkIfExists(this.paths.journalFile)
      this.index.delete(id)
      return true
    })
  }

  async clearHistory(): Promise<void> {
    await this.ready
    await this.runMutation(async () => {
      const ids = [...this.index.keys()]
      if (ids.length === 0) return
      await this.writeOperation({ version: 1, operation: 'clear' })
      for (const id of ids) {
        await this.unlinkIfExists(this.entryPath(id))
        await this.unlinkIfExists(this.indexPath(id))
      }
      await this.unlinkIfExists(this.paths.journalFile)
      this.index.clear()
    })
  }
}

function hashId(id: string): string {
  return createHash('sha256').update(id).digest('hex')
}

function isIndexShardFile(file: string): boolean {
  return /^[a-f0-9]{64}\.json$/.test(file)
}

function previewFor(value: unknown): string {
  const text =
    typeof value === 'string'
      ? value
      : value && typeof value === 'object' && 'text' in value && typeof value.text === 'string'
        ? value.text
        : ''
  return text.slice(0, previewLength)
}

function parseHistoryItem(value: unknown): HistoryItem | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (
    !isBoundedIdentifier(record.id) ||
    typeof record.timestamp !== 'number' ||
    !Number.isFinite(record.timestamp) ||
    !isHistoryText(record.text) ||
    (record.source !== undefined &&
      record.source !== 'overlay' &&
      record.source !== 'transcription') ||
    (record.originalText !== undefined && !isHistoryText(record.originalText)) ||
    (record.lastEditedAt !== undefined &&
      (typeof record.lastEditedAt !== 'number' || !Number.isFinite(record.lastEditedAt))) ||
    (record.editCount !== undefined &&
      (typeof record.editCount !== 'number' ||
        !Number.isSafeInteger(record.editCount) ||
        record.editCount < 0)) ||
    (record.editorState !== undefined && !isHistoryText(record.editorState)) ||
    (record.formattedText !== undefined && !isHistoryText(record.formattedText))
  ) {
    return null
  }

  const item: HistoryItem = {
    id: record.id,
    text: record.text,
    timestamp: record.timestamp
  }
  if (record.source !== undefined) item.source = record.source
  if (record.originalText !== undefined) item.originalText = record.originalText
  if (record.lastEditedAt !== undefined) item.lastEditedAt = record.lastEditedAt
  if (record.editCount !== undefined) item.editCount = record.editCount
  if (record.editorState !== undefined) item.editorState = record.editorState
  if (record.formattedText !== undefined) item.formattedText = record.formattedText
  return item
}

function parseIndexEntry(value: string): HistoryIndexEntry {
  const parsed: unknown = JSON.parse(value)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('id' in parsed) ||
    !isBoundedIdentifier(parsed.id) ||
    !('timestamp' in parsed) ||
    typeof parsed.timestamp !== 'number' ||
    !Number.isFinite(parsed.timestamp) ||
    !('preview' in parsed) ||
    !isHistoryText(parsed.preview)
  ) {
    throw new Error('LocalHistoryRepository: history index entry is invalid')
  }
  return {
    id: parsed.id,
    timestamp: parsed.timestamp,
    preview: parsed.preview
  }
}

function parseJournal(value: string): HistoryJournal {
  const parsed: unknown = JSON.parse(value)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('version' in parsed) ||
    parsed.version !== 1
  ) {
    throw new Error('LocalHistoryRepository: history operation journal is invalid')
  }
  if ('operation' in parsed && parsed.operation === 'upsert' && 'item' in parsed) {
    const item = parseHistoryItem(parsed.item)
    if (item) return { version: 1, operation: 'upsert', item }
  }
  if (
    'operation' in parsed &&
    parsed.operation === 'delete' &&
    'ids' in parsed &&
    Array.isArray(parsed.ids) &&
    parsed.ids.every(isBoundedIdentifier)
  ) {
    return { version: 1, operation: 'delete', ids: parsed.ids }
  }
  if ('operation' in parsed && parsed.operation === 'clear') {
    return { version: 1, operation: 'clear' }
  }
  throw new Error('LocalHistoryRepository: history operation journal is invalid')
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}
