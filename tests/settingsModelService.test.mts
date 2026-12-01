import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import { OPENAI_TRANSCRIPTION_MODEL } from '../src/common/constants.ts'
import type { ProviderKeyStatus } from '../src/common/ipcEvents.ts'
import type { SettingsWhisperModelId } from '../src/common/types/settingsModels.ts'
import type { InstalledModel } from '../src/main/services/ModelFileService.ts'
import {
  SettingsModelService,
  type SettingsTranscriptionSelection,
  type SettingsTranscriptionSelectionPort
} from '../src/main/features/transcription/SettingsModelService.ts'
import type { ModelFileService } from '../src/main/services/ModelFileService.ts'
import type { ModelInstallJobService } from '../src/main/features/transcription/ModelInstallJobService.ts'

/**
 * The install pipeline and the durable store stay out of these tests. What is under test is the
 * projection Settings draws from and the selection transition an uninstall owns, so both are
 * driven through injected ports over an in-memory model roster.
 */
const installedModel = (id: SettingsWhisperModelId, isValid = true): InstalledModel => ({
  id,
  name: id,
  filePath: `/tmp/${id}.bin`,
  fileSize: 1,
  isValid,
  type: 'whisper'
})

interface Harness {
  service: SettingsModelService
  selection: () => string
  /** Read by the jobs fake so a test can drive the removal-failure branch. */
  uninstallSucceeds: boolean
  /** Paths handed to the injected file-browser reveal, in call order. */
  revealedPaths: string[]
}

const createHarness = (options: {
  installed: SettingsWhisperModelId[]
  invalid?: SettingsWhisperModelId[]
  selected: string
  keyStatus?: ProviderKeyStatus
  uninstallSucceeds?: boolean
}): Harness => {
  const installed = new Set(options.installed)
  const invalid = new Set(options.invalid ?? [])
  const state = { modelId: options.selected, revision: 0 }
  const harness = {
    uninstallSucceeds: options.uninstallSucceeds ?? true,
    selection: () => state.modelId,
    revealedPaths: [] as string[]
  }

  const selection: SettingsTranscriptionSelectionPort = {
    getSelection: () => ({ ...state }),
    setSelectedModelId: (modelId) => {
      state.modelId = modelId
      state.revision += 1
    },
    compareAndSetSelection: (
      expected: SettingsTranscriptionSelection,
      modelId: string
    ): SettingsTranscriptionSelection | null => {
      if (state.modelId !== expected.modelId || state.revision !== expected.revision) return null
      state.modelId = modelId
      state.revision += 1
      return { ...state }
    },
    getOpenAiKeyStatus: () => options.keyStatus ?? 'not-configured'
  }

  const jobs = Object.assign(new EventEmitter(), {
    getProbe: async () => ({ jobs: [], installedCount: installed.size, activeModelId: null }),
    start: async () => ({ status: 'accepted' as const, job: null }),
    selectInstalledModel: async (modelId: SettingsWhisperModelId) => {
      if (!installed.has(modelId) || invalid.has(modelId)) return false
      state.modelId = modelId
      state.revision += 1
      return true
    },
    refreshActiveSelection: async () => undefined,
    uninstall: async (modelId: SettingsWhisperModelId) => {
      if (!harness.uninstallSucceeds) return false
      installed.delete(modelId)
      invalid.delete(modelId)
      return true
    }
  }) as unknown as ModelInstallJobService

  const modelFileService = {
    getInstalledModels: async () => [...installed].map((id) => installedModel(id, !invalid.has(id)))
  } as unknown as ModelFileService

  return {
    ...harness,
    service: new SettingsModelService({
      jobs,
      modelFileService,
      selection,
      revealItemInFolder: (path) => harness.revealedPaths.push(path)
    })
  }
}

test('reveal hands the installed model path to the injected file browser', async () => {
  const harness = createHarness({ installed: ['base.en'], selected: 'base.en' })
  assert.deepEqual(await harness.service.reveal('base.en'), { status: 'success' })
  assert.deepEqual(harness.revealedPaths, ['/tmp/base.en.bin'])
})

test('reveal refuses models that are missing or invalid without touching the file browser', async () => {
  const harness = createHarness({
    installed: ['small.en'],
    invalid: ['small.en'],
    selected: 'gpt-transcribe'
  })
  assert.equal((await harness.service.reveal('base.en')).status, 'error')
  assert.equal((await harness.service.reveal('small.en')).status, 'error')
  assert.deepEqual(harness.revealedPaths, [])
})

test('uninstalling the active model moves the selection to the remaining installed local model', async () => {
  const harness = createHarness({ installed: ['base.en', 'small.en'], selected: 'small.en' })

  const result = await harness.service.uninstall('small.en')

  assert.equal(result.status, 'success')
  assert.equal(harness.selection(), 'base.en')
  assert.equal(result.snapshot.selectedModelId, 'base.en')
  assert.equal(result.snapshot.activeLocalModelId, 'base.en')
  const rows = result.snapshot.rows
  assert.equal(rows.find((row) => row.modelId === 'base.en')?.active, true)
  assert.equal(rows.find((row) => row.modelId === 'small.en')?.installed, false)
  assert.equal(rows.find((row) => row.modelId === 'small.en')?.active, false)
  harness.service.dispose()
})

test('uninstalling the last usable local model leaves no row claiming to be in use', async () => {
  // The defect this closes: `active` followed the persisted selection, so the removed model
  // rendered `In use` beside its own `Install` button until another model was chosen.
  const harness = createHarness({
    installed: ['small.en'],
    selected: 'small.en',
    keyStatus: 'configured'
  })

  const result = await harness.service.uninstall('small.en')

  assert.equal(result.status, 'success')
  assert.equal(
    result.snapshot.rows.some((row) => row.active),
    false
  )
  assert.equal(result.snapshot.activeLocalModelId, null)
  assert.equal(
    result.snapshot.rows.some((row) => row.installed && row.valid),
    false
  )
  // Cloud is never chosen on the user's behalf, so the standing preference is all that is left
  // behind and the renderer must ask for an explicit choice.
  assert.notEqual(result.snapshot.selectedModelId, OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(result.snapshot.cloud.available, true)
  harness.service.dispose()
})

test('a corrupt selected model is reported unavailable rather than in use', async () => {
  const harness = createHarness({
    installed: ['base.en'],
    invalid: ['base.en'],
    selected: 'base.en'
  })

  const snapshot = await harness.service.getSnapshot()

  const row = snapshot.rows.find((candidate) => candidate.modelId === 'base.en')
  assert.equal(row?.installed, true)
  assert.equal(row?.valid, false)
  assert.equal(row?.active, false)
  assert.equal(snapshot.activeLocalModelId, null)
  harness.service.dispose()
})

test('the snapshot keeps installed model paths main-owned', async () => {
  const harness = createHarness({
    installed: ['base.en'],
    selected: 'base.en'
  })

  const snapshot = await harness.service.getSnapshot()

  const installedRow = snapshot.rows.find((row) => row.modelId === 'base.en')
  assert.equal(installedRow?.installed, true)
  assert.equal(installedRow?.valid, true)
  assert.equal(Object.hasOwn(installedRow!, 'filePath'), false)

  const notInstalledRow = snapshot.rows.find((row) => row.modelId === 'small.en')
  assert.equal(notInstalledRow?.installed, false)
  assert.equal(Object.hasOwn(notInstalledRow!, 'filePath'), false)
  harness.service.dispose()
})

test('a failed uninstall restores the replaced selection and reports the failure', async () => {
  const harness = createHarness({
    installed: ['base.en', 'small.en'],
    selected: 'small.en',
    uninstallSucceeds: false
  })

  const result = await harness.service.uninstall('small.en')

  assert.equal(result.status, 'error')
  assert.equal(harness.selection(), 'small.en')
  assert.equal(result.snapshot.rows.find((row) => row.modelId === 'small.en')?.active, true)
  harness.service.dispose()
})

test('uninstalling an inactive model does not disturb the selection', async () => {
  const harness = createHarness({ installed: ['base.en', 'small.en'], selected: 'base.en' })

  const result = await harness.service.uninstall('small.en')

  assert.equal(result.status, 'success')
  assert.equal(harness.selection(), 'base.en')
  assert.equal(result.snapshot.rows.find((row) => row.modelId === 'base.en')?.active, true)
  harness.service.dispose()
})

test('an explicit cloud selection survives an uninstall and keeps every local row inactive', async () => {
  const harness = createHarness({
    installed: ['base.en'],
    selected: OPENAI_TRANSCRIPTION_MODEL,
    keyStatus: 'configured'
  })

  const result = await harness.service.uninstall('base.en')

  assert.equal(result.status, 'success')
  assert.equal(harness.selection(), OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(
    result.snapshot.rows.some((row) => row.active),
    false
  )
  harness.service.dispose()
})
