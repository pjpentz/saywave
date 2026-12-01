import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { OPENAI_TRANSCRIPTION_MODEL } from '../src/common/constants.ts'
import {
  DEFAULT_ONBOARDING_SEMANTIC_STATE,
  type OnboardingWhisperModelId
} from '../src/common/types/onboarding.ts'
import { SettingsKeys } from '../src/common/ipcEvents.ts'
import { OnboardingService } from '../src/main/features/readiness/OnboardingService.ts'
import {
  ModelInstallJobService,
  type ActiveTranscriptionModelPort
} from '../src/main/features/transcription/ModelInstallJobService.ts'
import { SettingsModelService } from '../src/main/features/transcription/SettingsModelService.ts'
import {
  ModelDownloadService,
  type ModelDownloadInfo,
  type ModelDownloadTransport,
  type ModelDownloadTransportResult
} from '../src/main/services/ModelDownloadService.ts'
import { ModelFileService } from '../src/main/services/ModelFileService.ts'
import type { SettingsModelSnapshot } from '../src/common/types/settingsModels.ts'

const roots: string[] = []
test.after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

const checksum = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const modelBytes: Record<OnboardingWhisperModelId, Uint8Array> = {
  'base.en': new Uint8Array([1, 2, 3, 4]),
  'small.en': new Uint8Array([5, 6, 7, 8]),
  'medium.en': new Uint8Array([9, 10, 11, 12])
}

const catalog = (): Record<OnboardingWhisperModelId, ModelDownloadInfo> =>
  Object.fromEntries(
    Object.entries(modelBytes).map(([modelId, bytes]) => [
      modelId,
      {
        name: modelId,
        url: `https://catalog.invalid/${modelId}`,
        expectedSize: bytes.byteLength,
        sha256: checksum(bytes),
        allowedRedirectApexDomains: ['catalog.invalid'],
        description: `${modelId} fixture`,
        type: 'whisper'
      }
    ])
  ) as Record<OnboardingWhisperModelId, ModelDownloadInfo>

interface Harness {
  root: string
  files: ModelFileService
  downloads: ModelDownloadService
  jobs: ModelInstallJobService
  getSelected(): string
  getSelection(): { modelId: string; revision: number }
  compareAndSetSelection(
    expected: { modelId: string; revision: number },
    modelId: string
  ): { modelId: string; revision: number } | null
  setSelected(modelId: string): void
}

const harness = (transport: ModelDownloadTransport): Harness => {
  const root = mkdtempSync(join(tmpdir(), 'saywave-install-jobs-'))
  roots.push(root)
  const files = new ModelFileService({
    modelsDirectory: root,
    validator: { validate: async () => true }
  })
  const downloads = new ModelDownloadService({
    modelFileService: files,
    catalog: catalog(),
    transport
  })
  let selected = 'gpt-transcribe'
  let revision = 0
  const selection: ActiveTranscriptionModelPort = {
    getActiveModelId: () => selected,
    setActiveModelId: (modelId) => {
      selected = modelId
      revision += 1
    }
  }
  const jobs = new ModelInstallJobService({
    modelFileService: files,
    downloadService: downloads,
    selection,
    system: { totalMemoryBytes: () => 32 * 1024 ** 3 }
  })
  return {
    root,
    files,
    downloads,
    jobs,
    getSelected: () => selected,
    getSelection: () => ({ modelId: selected, revision }),
    compareAndSetSelection: (expected, modelId) => {
      if (selected !== expected.modelId || revision !== expected.revision) return null
      selected = modelId
      revision += 1
      return { modelId: selected, revision }
    },
    setSelected: (modelId) => {
      selected = modelId
      revision += 1
    }
  }
}

const waitForInstalled = async (
  jobs: ModelInstallJobService,
  expected: Set<OnboardingWhisperModelId>
): Promise<void> => {
  const probe = await jobs.getProbe()
  for (const job of probe.jobs) if (job.phase === 'installed') expected.delete(job.modelId)
  if (expected.size === 0) return
  await new Promise<void>((resolve) => {
    const listener = (snapshot: { modelId: OnboardingWhisperModelId; phase: string }): void => {
      if (snapshot.phase === 'installed') expected.delete(snapshot.modelId)
      if (expected.size === 0) {
        jobs.off('changed', listener)
        resolve()
      }
    }
    jobs.on('changed', listener)
  })
}

test('reversed concurrent completions leave the last verified install active and selected', async () => {
  const completions = new Map<
    OnboardingWhisperModelId,
    (value: ModelDownloadTransportResult) => void
  >()
  const started = new Set<OnboardingWhisperModelId>()
  const { jobs, getSelected } = harness({
    download(model, context) {
      const modelId = model.name as OnboardingWhisperModelId
      started.add(modelId)
      context.onProgress(2, 4)
      return new Promise((resolve) => completions.set(modelId, resolve))
    }
  })

  const base = await jobs.start('base.en')
  const small = await jobs.start('small.en')
  assert.equal(base.status, 'accepted')
  assert.equal(small.status, 'accepted')
  assert.equal(base.status === 'accepted' && base.job.selected, true)
  assert.equal(small.status === 'accepted' && small.job.selected, true)
  assert.equal(getSelected(), 'gpt-transcribe')

  const startingProbe = await jobs.getProbe()
  assert.equal(startingProbe.activeModelId, null)
  assert.equal(startingProbe.jobs.find((job) => job.modelId === 'base.en')?.selected, false)
  assert.equal(startingProbe.jobs.find((job) => job.modelId === 'small.en')?.selected, true)

  while (started.size < 2) await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(started, new Set(['base.en', 'small.en']))
  assert.equal(
    (await jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')?.phase,
    'downloading'
  )

  const smallBytes = modelBytes['small.en']
  completions.get('small.en')!({
    bytes: smallBytes,
    contentLength: smallBytes.byteLength,
    sha256: checksum(smallBytes)
  })
  await waitForInstalled(jobs, new Set(['small.en']))
  assert.equal(getSelected(), 'small.en')
  const afterSmall = await jobs.getProbe()
  assert.equal(afterSmall.activeModelId, 'small.en')
  assert.equal(afterSmall.jobs.find((job) => job.modelId === 'small.en')?.selected, true)
  assert.equal(afterSmall.jobs.find((job) => job.modelId === 'base.en')?.selected, false)

  const baseBytes = modelBytes['base.en']
  completions.get('base.en')!({
    bytes: baseBytes,
    contentLength: baseBytes.byteLength,
    sha256: checksum(baseBytes)
  })
  await waitForInstalled(jobs, new Set(['base.en']))

  const probe = await jobs.getProbe()
  assert.equal(probe.installedCount, 2)
  assert.equal(probe.activeModelId, 'base.en')
  assert.equal(probe.jobs.find((job) => job.modelId === 'small.en')?.selected, false)
  assert.equal(probe.jobs.find((job) => job.modelId === 'base.en')?.selected, true)
  jobs.dispose()
})

test('a real install start keeps local onboarding gated without changing production', async () => {
  const { jobs, getSelected } = harness({
    async download() {
      return await new Promise<ModelDownloadTransportResult>(() => undefined)
    }
  })
  const semantic = { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' as const }
  const onboarding = new OnboardingService({
    settings: {
      getSetting: (key: string) =>
        key === SettingsKeys.ONBOARDING_SEMANTIC_STATE ? semantic : 'gpt-transcribe',
      setSetting: () => undefined,
      getApiKeyStatus: () => 'not-configured'
    } as never,
    models: jobs,
    permissions: {
      refresh: () => ({ microphone: 'not-determined', accessibility: 'not-granted' }),
      onProbeChanged: () => () => undefined
    } as never,
    hotkeys: {
      getOnboardingHotkeyProbe: () => ({ phase: 'idle', bindings: [], startUsable: true }),
      onHotkeyProbeChanged: () => () => undefined
    } as never
  })

  const result = await jobs.start('base.en')
  assert.equal(result.status, 'accepted')
  assert.equal(result.status === 'accepted' && result.job.selected, true)
  assert.equal(getSelected(), 'gpt-transcribe')

  const snapshot = await onboarding.getSnapshot()
  assert.equal(snapshot.models.activeModelId, null)
  assert.equal(snapshot.models.jobs.find((job) => job.modelId === 'base.en')?.selected, true)
  assert.deepEqual(snapshot.transcription, {
    choice: 'local',
    state: 'local-model-installing',
    selectedModelId: 'base.en',
    mayAdvance: false,
    usableNow: false
  })

  onboarding.dispose()
  jobs.dispose()
})

test('a partial download resets visually after restart without changing the completed selection', async () => {
  let selected = 'base.en'
  const root = mkdtempSync(join(tmpdir(), 'saywave-install-jobs-recovery-'))
  roots.push(root)
  const files = new ModelFileService({
    modelsDirectory: root,
    validator: { validate: async () => true }
  })
  writeFileSync(join(root, 'ggml-base.en.bin'), modelBytes['base.en'])
  const downloads = new ModelDownloadService({
    modelFileService: files,
    catalog: catalog(),
    transport: {
      async download() {
        throw new Error('interrupted')
      }
    }
  })
  const selection: ActiveTranscriptionModelPort = {
    getActiveModelId: () => selected,
    setActiveModelId: (modelId) => {
      selected = modelId
    }
  }
  const jobs = new ModelInstallJobService({
    modelFileService: files,
    downloadService: downloads,
    selection,
    system: { totalMemoryBytes: () => 32 * 1024 ** 3 }
  })

  const partialPath = join(root, 'temp', 'small.en.downloading')
  mkdirSync(join(root, 'temp'), { recursive: true })
  writeFileSync(partialPath, modelBytes['small.en'].slice(0, 2))
  writeFileSync(
    `${partialPath}.resume.json`,
    JSON.stringify({
      version: 1,
      modelName: 'small.en',
      expectedSize: 4,
      sha256: checksum(modelBytes['small.en']),
      etag: '"fixture-v1"'
    })
  )

  const probe = await jobs.getProbe()
  assert.equal(selected, 'base.en')
  assert.equal(probe.activeModelId, 'base.en')
  assert.equal(probe.jobs.find((job) => job.modelId === 'base.en')?.phase, 'installed')
  assert.deepEqual(
    probe.jobs.find((job) => job.modelId === 'small.en'),
    {
      modelId: 'small.en',
      phase: 'not-installed',
      downloadedBytes: 0,
      totalBytes: 4,
      percentage: 0,
      selected: false,
      retryable: false
    }
  )
  assert.equal(existsSync(partialPath), true)
  assert.equal(existsSync(`${partialPath}.resume.json`), true)
  jobs.dispose()
})

test('late progress updates preserve failure codes until a retry explicitly clears them', async () => {
  let attempts = 0
  const { jobs } = harness({
    async download() {
      attempts += 1
      if (attempts === 1) throw new Error('not used')
      const bytes = modelBytes['base.en']
      return {
        bytes,
        contentLength: bytes.byteLength,
        sha256: checksum(bytes)
      }
    }
  })
  const internal = jobs as unknown as {
    update(
      modelId: OnboardingWhisperModelId,
      patch: { phase?: string; percentage?: number; errorCode?: string }
    ): void
  }

  let failed = false
  jobs.on('changed', (snapshot) => {
    if (snapshot.modelId === 'base.en' && snapshot.phase === 'failed') failed = true
  })
  assert.equal((await jobs.start('base.en')).status, 'accepted')
  while (!failed) await new Promise((resolve) => setImmediate(resolve))

  internal.update('base.en', { percentage: 50 })
  let snapshot = (await jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')!
  assert.equal(snapshot.errorCode, 'INSTALL_FAILED')

  assert.equal((await jobs.start('base.en')).status, 'accepted')
  snapshot = (await jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')!
  assert.equal(snapshot.errorCode, undefined)
  await waitForInstalled(jobs, new Set(['base.en']))
  snapshot = (await jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')!
  assert.equal(snapshot.errorCode, undefined)
  jobs.dispose()
})

test('validated durable partial looks reset after restart and resumes with exact ETag/range', async () => {
  let sawResume: { offset: number; etag: string } | undefined
  const { root, jobs } = harness({
    async download(model, context) {
      sawResume = context.resume
      const full = modelBytes[model.name as OnboardingWhisperModelId]
      return {
        bytes: full.slice(context.resume?.offset ?? 0),
        contentLength: full.byteLength - (context.resume?.offset ?? 0),
        rangeStart: context.resume?.offset,
        etag: context.resume?.etag
      }
    }
  })
  const partialPath = join(root, 'temp', 'base.en.downloading')
  mkdirSync(join(root, 'temp'), { recursive: true })
  writeFileSync(partialPath, modelBytes['base.en'].slice(0, 2))
  writeFileSync(
    `${partialPath}.resume.json`,
    JSON.stringify({
      version: 1,
      modelName: 'base.en',
      expectedSize: 4,
      sha256: checksum(modelBytes['base.en']),
      etag: '"fixture-v1"'
    })
  )

  const before = await jobs.getProbe()
  const reset = before.jobs.find((job) => job.modelId === 'base.en')!
  assert.equal(reset.phase, 'not-installed')
  assert.equal(reset.percentage, 0)
  assert.equal(reset.retryable, false)
  assert.equal(reset.selected, false)

  assert.equal((await jobs.start('base.en')).status, 'accepted')
  await waitForInstalled(jobs, new Set(['base.en']))
  assert.deepEqual(sawResume, { offset: 2, etag: '"fixture-v1"' })
  jobs.dispose()
})

test('explicit cancellation returns the job to Install and removes every download artifact', async () => {
  let started!: () => void
  const downloadStarted = new Promise<void>((resolve) => {
    started = resolve
  })
  const current = harness({
    download(model, context) {
      const modelId = model.name as OnboardingWhisperModelId
      const partialPath = join(current.root, 'temp', `${modelId}.downloading`)
      mkdirSync(join(current.root, 'temp'), { recursive: true })
      writeFileSync(partialPath, modelBytes[modelId].slice(0, 2))
      writeFileSync(
        `${partialPath}.resume.json`,
        JSON.stringify({
          version: 1,
          modelName: modelId,
          expectedSize: model.expectedSize,
          sha256: model.sha256,
          etag: '"fixture-v1"'
        })
      )
      context.onProgress(2, model.expectedSize)
      started()
      return new Promise((_, reject) =>
        context.signal.addEventListener('abort', () => reject(new Error('cancelled')), {
          once: true
        })
      )
    }
  })
  const phases: string[] = []
  current.jobs.on('changed', (job) => {
    if (job.modelId === 'base.en') phases.push(job.phase)
  })

  assert.equal((await current.jobs.start('base.en')).status, 'accepted')
  await downloadStarted
  assert.equal(await current.jobs.cancel('base.en'), true)

  let reset = (await current.jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')!
  while (reset.phase !== 'not-installed') {
    await new Promise((resolve) => setImmediate(resolve))
    reset = (await current.jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')!
  }

  assert.deepEqual(reset, {
    modelId: 'base.en',
    phase: 'not-installed',
    downloadedBytes: 0,
    totalBytes: 4,
    percentage: 0,
    selected: false,
    retryable: false
  })
  assert.equal(phases.includes('interrupted'), false)
  const partialPath = join(current.root, 'temp', 'base.en.downloading')
  assert.equal(existsSync(partialPath), false)
  assert.equal(existsSync(`${partialPath}.resume.json`), false)
  assert.equal(existsSync(join(current.root, 'ggml-base.en.bin')), false)
  current.jobs.dispose()
})

test('a cancel between a completed download and its install abandons the job', async () => {
  let downloadFinished!: () => void
  const downloadSettled = new Promise<void>((resolve) => {
    downloadFinished = resolve
  })
  let releaseRun!: () => void
  const cancelDelivered = new Promise<void>((resolve) => {
    releaseRun = resolve
  })
  const current = harness({
    async download(model) {
      const bytes = modelBytes[model.name as OnboardingWhisperModelId]
      return { bytes, contentLength: bytes.byteLength, sha256: checksum(bytes) }
    }
  })
  const temporaryPath = join(current.root, 'temp', 'base.en.downloading')
  // Park the job exactly where the audit found the race: the transfer has finished and its abort
  // controller is gone, so `cancelDownload` alone can no longer stop the install from committing.
  const completeDownload = current.downloads.downloadModel.bind(current.downloads)
  current.downloads.downloadModel = async (modelId: string): Promise<string> => {
    const path = await completeDownload(modelId)
    downloadFinished()
    await cancelDelivered
    return path
  }

  assert.equal((await current.jobs.start('base.en')).status, 'accepted')
  await downloadSettled
  assert.equal(existsSync(temporaryPath), true)
  assert.equal(await current.jobs.cancel('base.en'), true)
  releaseRun()

  const settled = async (): Promise<{ phase: string }> => {
    // Bounded so a regression that installs anyway fails on the assertion instead of hanging.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const probe = await current.jobs.getProbe()
      const entry = probe.jobs.find((candidate) => candidate.modelId === 'base.en')!
      if (!['queued', 'downloading', 'verifying', 'installing'].includes(entry.phase)) return entry
      await new Promise((resolve) => setImmediate(resolve))
    }
    throw new Error('the cancelled job never left an active phase')
  }
  const job = await settled()
  assert.deepEqual(job, {
    modelId: 'base.en',
    phase: 'not-installed',
    downloadedBytes: 0,
    totalBytes: 4,
    percentage: 0,
    selected: false,
    retryable: false
  })
  assert.equal(existsSync(temporaryPath), false)
  assert.equal(existsSync(`${temporaryPath}.resume.json`), false)
  assert.equal(existsSync(join(current.root, 'ggml-base.en.bin')), false)
  assert.equal(current.getSelected(), 'gpt-transcribe')
  current.jobs.dispose()
})

test('a cancel while the install itself is in flight removes the artifact before activation', async () => {
  let installStarted!: () => void
  const installReached = new Promise<void>((resolve) => {
    installStarted = resolve
  })
  let releaseInstall!: () => void
  const cancelDelivered = new Promise<void>((resolve) => {
    releaseInstall = resolve
  })
  const current = harness({
    async download(model) {
      const bytes = modelBytes[model.name as OnboardingWhisperModelId]
      return { bytes, contentLength: bytes.byteLength, sha256: checksum(bytes) }
    }
  })
  // Park the job inside `installModel`, where the abort controller is long gone and only the
  // post-install sticky-flag check can still honour the cancel.
  const completeInstall = current.downloads.installModel.bind(current.downloads)
  current.downloads.installModel = async (
    temporaryPath: string,
    modelId: string
  ): Promise<string> => {
    installStarted()
    await cancelDelivered
    return completeInstall(temporaryPath, modelId)
  }

  assert.equal((await current.jobs.start('base.en')).status, 'accepted')
  await installReached
  assert.equal(await current.jobs.cancel('base.en'), true)
  releaseInstall()

  const settled = async (): Promise<{ phase: string }> => {
    // Bounded so a regression that activates anyway fails on the assertion instead of hanging.
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const probe = await current.jobs.getProbe()
      const entry = probe.jobs.find((candidate) => candidate.modelId === 'base.en')!
      if (!['queued', 'downloading', 'verifying', 'installing'].includes(entry.phase)) return entry
      await new Promise((resolve) => setImmediate(resolve))
    }
    throw new Error('the cancelled job never left an active phase')
  }
  const job = await settled()
  assert.equal(job.phase, 'not-installed')
  assert.equal(existsSync(join(current.root, 'ggml-base.en.bin')), false)
  assert.equal(current.getSelected(), 'gpt-transcribe')
  current.jobs.dispose()
})

test('uninstall is refused while the same model is still downloading', async () => {
  let started!: () => void
  const downloadStarted = new Promise<void>((resolve) => {
    started = resolve
  })
  const current = harness({
    download(_model, context) {
      // An artifact already on disk proves the refusal comes from the phase guard rather than from
      // the model simply being absent.
      writeFileSync(join(current.root, 'ggml-base.en.bin'), modelBytes['base.en'])
      started()
      return new Promise((_, reject) =>
        context.signal.addEventListener('abort', () => reject(new Error('cancelled')), {
          once: true
        })
      )
    }
  })

  assert.equal((await current.jobs.start('base.en')).status, 'accepted')
  await downloadStarted
  assert.equal(await current.jobs.uninstall('base.en'), false)
  assert.equal(existsSync(join(current.root, 'ggml-base.en.bin')), true)
  assert.equal(await current.jobs.cancel('base.en'), true)
  current.jobs.dispose()
})

test('an unknown free-space reading still allows an install to start', async () => {
  const current = harness({
    async download(model) {
      const bytes = modelBytes[model.name as OnboardingWhisperModelId]
      return { bytes, contentLength: bytes.byteLength, sha256: checksum(bytes) }
    }
  })

  current.files.getAvailableSpace = async () => 1
  const refused = await current.jobs.start('base.en')
  assert.equal(refused.status, 'error')
  assert.equal(refused.status === 'error' && refused.code, 'INSUFFICIENT_SPACE')

  current.files.getAvailableSpace = async () => null
  assert.equal((await current.jobs.start('base.en')).status, 'accepted')
  await waitForInstalled(current.jobs, new Set(['base.en']))
  assert.equal(current.getSelected(), 'base.en')
  current.jobs.dispose()
})

test('job failures are finite, retryable, and do not expose transport details', async () => {
  const { jobs } = harness({
    async download() {
      throw new Error('timeout')
    }
  })
  const failures: Array<{ phase: string; errorCode?: string }> = []
  jobs.on('changed', (snapshot) => {
    if (snapshot.phase === 'failed') failures.push(snapshot)
  })

  assert.equal((await jobs.start('medium.en')).status, 'accepted')
  while (failures.length === 0) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(failures[0]?.errorCode, 'TIMEOUT')
  const failed = (await jobs.getProbe()).jobs.find((job) => job.modelId === 'medium.en')!
  assert.equal(failed.retryable, true)
  assert.equal('message' in failed, false)
  jobs.dispose()
})

test('an invalid managed artifact can be uninstalled or replaced by Retry', async () => {
  const root = mkdtempSync(join(tmpdir(), 'saywave-invalid-install-job-'))
  roots.push(root)
  const files = new ModelFileService({
    modelsDirectory: root,
    validator: {
      validate: async (filePath) =>
        checksum(readFileSync(filePath)) === checksum(modelBytes['base.en'])
    }
  })
  files.getAvailableSpace = async () => ((await files.modelExists('base.en')) ? 1 : 5)
  const downloads = new ModelDownloadService({
    modelFileService: files,
    catalog: catalog(),
    transport: {
      async download(model) {
        const bytes = modelBytes[model.name as OnboardingWhisperModelId]
        return { bytes, contentLength: bytes.byteLength, sha256: checksum(bytes) }
      }
    }
  })
  let selected = 'gpt-transcribe'
  const jobs = new ModelInstallJobService({
    modelFileService: files,
    downloadService: downloads,
    selection: {
      getActiveModelId: () => selected,
      setActiveModelId: (modelId) => {
        selected = modelId
      }
    },
    system: { totalMemoryBytes: () => 32 * 1024 ** 3 }
  })
  const modelPath = join(root, 'ggml-base.en.bin')
  writeFileSync(modelPath, new Uint8Array([99, 98, 97, 96]))

  const invalid = (await jobs.getProbe()).jobs.find((job) => job.modelId === 'base.en')!
  assert.equal(invalid.phase, 'failed')
  assert.equal(invalid.retryable, true)
  assert.equal(await jobs.uninstall('base.en'), true)

  writeFileSync(modelPath, new Uint8Array([99, 98, 97, 96]))
  assert.equal((await jobs.start('base.en')).status, 'accepted')
  await waitForInstalled(jobs, new Set(['base.en']))
  assert.equal(selected, 'base.en')
  assert.deepEqual(readFileSync(modelPath), Buffer.from(modelBytes['base.en']))
  jobs.dispose()
})

test('active uninstall does not remove the model when fallback selection persistence fails', async () => {
  let removed = false
  const installed = [
    { id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true },
    { id: 'small.en', name: 'Small', filePath: '/small', fileSize: 4, isValid: true }
  ]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: [
        { modelId: 'base.en', phase: 'installed', retryable: false },
        { modelId: 'small.en', phase: 'installed', retryable: false }
      ],
      installedCount: 2,
      activeModelId: 'base.en'
    }),
    selectInstalledModel: async (modelId: string) => modelId !== 'small.en',
    uninstall: async () => {
      removed = true
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: 'base.en', revision: 0 }),
      setSelectedModelId: () => undefined,
      compareAndSetSelection: () => {
        throw new Error('persistence failed')
      },
      getOpenAiKeyStatus: () => 'unknown'
    }
  })

  const result = await service.uninstall('base.en')
  assert.equal(result.status, 'error')
  assert.equal(result.status === 'error' && result.code, 'PERSISTENCE_FAILED')
  assert.equal(removed, false)
  service.dispose()
})

test('active uninstall preserves a newer selection instead of applying a stale fallback', async () => {
  let selected = 'base.en'
  let revision = 0
  let removed = false
  let compareCalls = 0
  const installed = [
    { id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true },
    { id: 'small.en', name: 'Small', filePath: '/small', fileSize: 4, isValid: true },
    { id: 'medium.en', name: 'Medium', filePath: '/medium', fileSize: 4, isValid: true }
  ]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    uninstall: async () => {
      removed = true
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        compareCalls += 1
        // Simulate a user selection or completed install winning immediately before the fallback.
        selected = 'medium.en'
        revision += 1
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'unknown'
    }
  })

  const result = await service.uninstall('base.en')
  assert.equal(result.status, 'success')
  assert.equal(removed, true)
  assert.equal(compareCalls, 1)
  assert.equal(selected, 'medium.en')
  service.dispose()
})

test('active uninstall aborts when the target is explicitly reselected with the same value', async () => {
  let revision = 0
  let removed = false
  const installed = [
    { id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true },
    { id: 'small.en', name: 'Small', filePath: '/small', fileSize: 4, isValid: true }
  ]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: 'base.en'
    }),
    uninstall: async () => {
      removed = true
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: 'base.en', revision }),
      setSelectedModelId: () => {
        revision += 1
      },
      compareAndSetSelection: () => {
        // An explicit same-value selection advances the authoritative write revision.
        revision += 1
        return null
      },
      getOpenAiKeyStatus: () => 'unknown'
    }
  })

  const result = await service.uninstall('base.en')
  assert.equal(result.status, 'error')
  assert.equal(result.status === 'error' && result.code, 'UNINSTALL_FAILED')
  assert.equal(removed, false)
  service.dispose()
})

const selectionDuringDeferredUninstall = async (
  initialSelection: 'base.en' | 'small.en'
): Promise<void> => {
  let selected = initialSelection
  let revision = 0
  let installed = [
    { id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true },
    { id: 'small.en', name: 'Small', filePath: '/small', fileSize: 4, isValid: true }
  ]
  let signalDeleteStarted!: () => void
  const deleteStarted = new Promise<void>((resolve) => {
    signalDeleteStarted = resolve
  })
  let finishDelete!: () => void
  const deleteFinished = new Promise<void>((resolve) => {
    finishDelete = resolve
  })
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    uninstall: async () => {
      signalDeleteStarted()
      await deleteFinished
      installed = installed.filter((model) => model.id !== 'base.en')
      return true
    },
    selectInstalledModel: async (modelId: string) => {
      if (!installed.some((model) => model.id === modelId)) return false
      selected = modelId
      revision += 1
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'unknown'
    }
  })

  const uninstall = service.uninstall('base.en')
  await deleteStarted
  let selectionSettled = false
  const selectTarget = service.select('base.en').finally(() => {
    selectionSettled = true
  })
  await Promise.resolve()
  assert.equal(selectionSettled, false)

  finishDelete()
  assert.equal((await uninstall).status, 'success')
  const selectionResult = await selectTarget
  assert.equal(selectionResult.status, 'error')
  assert.equal(selectionResult.status === 'error' && selectionResult.code, 'MODEL_UNAVAILABLE')
  assert.notEqual(selected, 'base.en')
  service.dispose()
}

test('active model cannot be reselected while its uninstall is deleting the artifact', async () => {
  await selectionDuringDeferredUninstall('base.en')
})

test('inactive model cannot be selected while its uninstall is deleting the artifact', async () => {
  await selectionDuringDeferredUninstall('small.en')
})

test('successful deletion reconciles a target selection written outside the Settings queue', async () => {
  let selected = 'small.en'
  let revision = 0
  let installed = [
    { id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true },
    { id: 'small.en', name: 'Small', filePath: '/small', fileSize: 4, isValid: true }
  ]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    uninstall: async () => {
      installed = installed.filter((model) => model.id !== 'base.en')
      // Simulate another main-owned flow selecting the target just before uninstall returns.
      selected = 'base.en'
      revision += 1
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'unknown'
    }
  })

  assert.equal((await service.uninstall('base.en')).status, 'success')
  assert.equal(selected, 'small.en')
  service.dispose()
})

test('removing the last local model does not silently select cloud', async () => {
  let selected = 'base.en'
  let revision = 0
  let installed = [{ id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true }]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    uninstall: async () => {
      installed = []
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (modelId === OPENAI_TRANSCRIPTION_MODEL) {
          throw new Error('must not select cloud implicitly')
        }
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'configured'
    }
  })

  const result = await service.uninstall('base.en')
  assert.equal(result.status, 'success')
  assert.equal(result.snapshot.selectedModelId, 'base.en')
  assert.equal(result.snapshot.activeLocalModelId, null)
  assert.equal(result.snapshot.cloud.available, true)
  service.dispose()
})

test('removing the last local model keeps an empty selection when cloud is unavailable', async () => {
  let selected = 'base.en'
  let revision = 0
  let installed = [{ id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true }]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    uninstall: async () => {
      installed = []
      return true
    },
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'not-configured'
    }
  })

  const result = await service.uninstall('base.en')
  assert.equal(result.status, 'success')
  assert.equal(result.snapshot.selectedModelId, 'base.en')
  assert.equal(result.snapshot.activeLocalModelId, null)
  service.dispose()
})

test('removing a cloud API key selects the next installed local transcription model', async () => {
  let selected = OPENAI_TRANSCRIPTION_MODEL
  let revision = 0
  const installed = [
    { id: 'small.en', name: 'Small', filePath: '/small', fileSize: 4, isValid: true },
    { id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true }
  ]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'not-configured'
    }
  })

  const snapshot = await service.reconcileUnavailableSelection()
  assert.equal(snapshot.selectedModelId, 'base.en')
  assert.equal(snapshot.activeLocalModelId, 'base.en')
  service.dispose()
})

test('cloud without a key stays selected when no local transcription model is installed', async () => {
  const selected = OPENAI_TRANSCRIPTION_MODEL
  const revision = 0
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({ jobs: [], installedCount: 0, activeModelId: selected }),
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => []
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: () => {
        throw new Error('must not invent a transcription model')
      },
      compareAndSetSelection: () => {
        throw new Error('must not invent a transcription model')
      },
      getOpenAiKeyStatus: () => 'not-configured'
    }
  })

  const snapshot = await service.reconcileUnavailableSelection()
  assert.equal(snapshot.selectedModelId, OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(snapshot.activeLocalModelId, null)
  service.dispose()
})

test('Settings model snapshots use durable jobs and recover an active uninstall to Base/Small/Medium order', async () => {
  const { files, jobs, getSelected, getSelection, compareAndSetSelection, setSelected } = harness({
    async download(model) {
      const bytes = modelBytes[model.name as OnboardingWhisperModelId]
      return { bytes, contentLength: bytes.byteLength, sha256: checksum(bytes) }
    }
  })
  assert.equal((await jobs.start('small.en')).status, 'accepted')
  await waitForInstalled(jobs, new Set(['small.en']))
  assert.equal((await jobs.start('base.en')).status, 'accepted')
  await waitForInstalled(jobs, new Set(['base.en']))

  const settingsModels = new SettingsModelService({
    jobs,
    modelFileService: files,
    selection: {
      getSelection,
      setSelectedModelId: setSelected,
      compareAndSetSelection,
      getOpenAiKeyStatus: () => 'unknown'
    }
  })
  const initial = await settingsModels.getSnapshot()
  assert.equal(initial.selectedModelId, 'base.en')
  assert.equal(initial.activeLocalModelId, 'base.en')
  assert.equal(initial.rows.find((row) => row.modelId === 'base.en')?.job?.phase, 'installed')
  assert.equal(
    initial.rows.some((row) => row.modelId === 'tiny.en'),
    false
  )

  const rejectedTiny = await settingsModels.select('tiny.en')
  assert.equal(rejectedTiny.status, 'error')
  assert.equal(rejectedTiny.status === 'error' && rejectedTiny.code, 'INVALID_MODEL')

  const removed = await settingsModels.uninstall('base.en')
  assert.equal(removed.status, 'success')
  assert.equal(getSelected(), 'small.en')
  const afterRemoval = await settingsModels.getSnapshot()
  assert.equal(afterRemoval.activeLocalModelId, 'small.en')
  assert.equal(afterRemoval.rows.find((row) => row.modelId === 'base.en')?.installed, false)

  const selectedUnavailableCloud = await settingsModels.select(OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(selectedUnavailableCloud.status, 'success')
  const cloudSnapshot = await settingsModels.getSnapshot()
  assert.equal(cloudSnapshot.selectedModelId, OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(cloudSnapshot.cloud.available, false)
  assert.equal(cloudSnapshot.activeLocalModelId, null)

  settingsModels.dispose()
  jobs.dispose()
})

test('a job change heals an unusable selection without overwriting a newer explicit choice', async () => {
  let selected = 'tiny.en'
  let revision = 0
  let keyStatus: 'configured' | 'not-configured' = 'configured'
  const installed: {
    id: string
    name: string
    filePath: string
    fileSize: number
    isValid: boolean
  }[] = []
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => keyStatus
    }
  })
  const published: SettingsModelSnapshot[] = []
  service.on('changed', (snapshot: SettingsModelSnapshot) => published.push(snapshot))

  // A completed install makes a local model usable while the persisted choice still is not.
  installed.push({ id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true })
  fakeJobs.emit('changed')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(selected, 'base.en')
  assert.equal(published.at(-1)?.selectedModelId, 'base.en')

  // An explicit cloud choice races a job change. The heal must not clobber the newer selection.
  const explicit = service.select(OPENAI_TRANSCRIPTION_MODEL)
  fakeJobs.emit('changed')
  await explicit
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(selected, OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(published.at(-1)?.selectedModelId, OPENAI_TRANSCRIPTION_MODEL)

  // Losing the key makes the cloud choice unusable, but an explicit cloud selection must stay
  // visible as blocked rather than silently becoming local behind the user's back.
  keyStatus = 'not-configured'
  fakeJobs.emit('changed')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(selected, OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(published.at(-1)?.selectedModelId, OPENAI_TRANSCRIPTION_MODEL)
  assert.equal(published.at(-1)?.cloud.available, false)
  service.dispose()
})

test('a leftover Tiny selection is replaced by the next installed local model', async () => {
  let selected = 'tiny.en'
  let revision = 0
  const installed = [{ id: 'base.en', name: 'Base', filePath: '/base', fileSize: 4, isValid: true }]
  const fakeJobs = new EventEmitter() as ModelInstallJobService
  Object.assign(fakeJobs, {
    getProbe: async () => ({
      jobs: installed.map((model) => ({
        modelId: model.id,
        phase: 'installed',
        retryable: false
      })),
      installedCount: installed.length,
      activeModelId: selected
    }),
    refreshActiveSelection: async () => undefined
  })
  const service = new SettingsModelService({
    jobs: fakeJobs,
    modelFileService: {
      // Withdrawn models are no longer discovered, so only the supported roster is installed.
      getInstalledModels: async () => installed
    } as unknown as ModelFileService,
    selection: {
      getSelection: () => ({ modelId: selected, revision }),
      setSelectedModelId: (modelId) => {
        selected = modelId
        revision += 1
      },
      compareAndSetSelection: (expected, modelId) => {
        if (selected !== expected.modelId || revision !== expected.revision) return null
        selected = modelId
        revision += 1
        return { modelId: selected, revision }
      },
      getOpenAiKeyStatus: () => 'not-configured'
    }
  })

  const snapshot = await service.reconcileUnavailableSelection()
  assert.equal(snapshot.selectedModelId, 'base.en')
  assert.equal(snapshot.activeLocalModelId, 'base.en')
  assert.equal(
    snapshot.rows.some((row) => row.modelId === 'tiny.en'),
    false
  )
  service.dispose()
})
