import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { ModelFileService, resolveModelsDirectory } from '../src/main/services/ModelFileService.ts'
import {
  ModelDownloadService,
  type ModelDownloadInfo
} from '../src/main/services/ModelDownloadService.ts'

const roots: string[] = []
const createRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'saywave-model-files-'))
  roots.push(root)
  return root
}

test.after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

const acceptingValidator = { validate: async () => true }

test('resolves one writable root below userData', () => {
  const userDataDirectory = join(createRoot(), 'profile')
  const modelsDirectory = resolveModelsDirectory(userDataDirectory)
  assert.equal(modelsDirectory, join(userDataDirectory, 'models'))

  const service = new ModelFileService({ modelsDirectory })
  assert.equal(service.getModelsDirectory(), modelsDirectory)
})

test('creates the Whisper directory and rejects traversal paths', async () => {
  const root = createRoot()
  const service = new ModelFileService({ modelsDirectory: root })
  await service.ensureModelsDirectory()
  assert.equal(existsSync(root), true)
  assert.match(service.getModelFilePath('base.en'), /ggml-base\.en\.bin$/)
  // `tiny.en` was withdrawn, so it is now an unsupported identifier like any other.
  for (const invalidId of ['../outside', 'base.en/../../outside', 'unknown-model', 'tiny.en']) {
    assert.throws(() => service.getModelFilePath(invalidId), /Unsupported model ID/)
  }
})

test('unreadable free space is reported as unknown rather than an invented figure', async () => {
  const root = createRoot()
  writeFileSync(join(root, 'not-a-directory'), 'blocks directory creation')
  const unavailable = new ModelFileService({
    modelsDirectory: join(root, 'not-a-directory', 'models')
  })
  // The historical fallback invented 1 GiB, which silently passed pre-flight checks on a full disk.
  assert.equal(await unavailable.getAvailableSpace(), null)

  const usable = new ModelFileService({ modelsDirectory: join(root, 'models') })
  const available = await usable.getAvailableSpace()
  assert.equal(typeof available, 'number')
  assert.equal((available ?? 0) > 0, true)
})

test('discovers installed Whisper models after restart and uninstalls safely', async () => {
  const root = createRoot()
  const files = new ModelFileService({ modelsDirectory: root, validator: acceptingValidator })
  await files.ensureModelsDirectory()
  const whisperTemporary = join(root, 'candidate-whisper.downloading')
  writeFileSync(whisperTemporary, 'whisper deterministic model')
  const artifact = (name: string, bytes: string): ModelDownloadInfo => ({
    name,
    url: `https://catalog.invalid/${name}`,
    expectedSize: Buffer.byteLength(bytes),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    allowedRedirectApexDomains: ['catalog.invalid'],
    description: 'test artifact',
    type: 'whisper'
  })
  const downloads = new ModelDownloadService({
    modelFileService: files,
    catalog: {
      'base.en': artifact('base.en', 'whisper deterministic model')
    }
  })
  const whisperPath = await downloads.installModel(whisperTemporary, 'base.en')
  assert.equal(existsSync(whisperPath), true)
  const restarted = new ModelFileService({ modelsDirectory: root, validator: acceptingValidator })
  assert.deepEqual(
    (await restarted.getInstalledModels()).map((model) => ({ id: model.id, type: model.type })),
    [{ id: 'base.en', type: 'whisper' }]
  )
  assert.equal(await downloads.uninstallModel('base.en'), true)
})

test('a leftover withdrawn Tiny artifact is neither discovered nor addressable', async () => {
  const root = createRoot()
  const files = new ModelFileService({ modelsDirectory: root, validator: acceptingValidator })
  await files.ensureModelsDirectory()
  writeFileSync(join(root, 'ggml-tiny.en.bin'), 'legacy tiny artifact')
  writeFileSync(join(root, 'ggml-base.en.bin'), 'supported artifact')

  assert.deepEqual(
    (await files.getInstalledModels()).map((model) => model.id),
    ['base.en']
  )
  assert.equal(await files.modelExists('tiny.en'), false)
  assert.throws(() => files.getModelFilePath('tiny.en'), /Unsupported model ID/)
  // The file is left untouched rather than deleted: it is the user's disk, not ours to reclaim.
  assert.equal(existsSync(join(root, 'ggml-tiny.en.bin')), true)
})
