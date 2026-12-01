import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { setImmediate as waitForImmediate } from 'node:timers/promises'
import test from 'node:test'

import { OPENAI_TRANSCRIPTION_MODEL } from '../src/common/constants.ts'
import { SettingsKeys, type ProviderKeyStatus } from '../src/common/ipcEvents.ts'
import {
  DEFAULT_ONBOARDING_SEMANTIC_STATE,
  type ModelInstallJobSnapshot,
  type OnboardingHotkeyProbe,
  type OnboardingModelProbe,
  type OnboardingPermissionProbe,
  type OnboardingSemanticState
} from '../src/common/types/onboarding.ts'
import type { Settings } from '../src/main/features/settings/Settings.ts'
import {
  OnboardingService,
  type OnboardingServiceOptions,
  type OnboardingSettingsPort
} from '../src/main/features/readiness/OnboardingService.ts'

const defaultPermissions: OnboardingPermissionProbe = {
  microphone: 'not-determined',
  accessibility: 'not-granted'
}

const defaultHotkeys: OnboardingHotkeyProbe = {
  phase: 'idle',
  bindings: [],
  startUsable: true
}

const modelJob = (
  phase: ModelInstallJobSnapshot['phase'],
  selected = true
): ModelInstallJobSnapshot => ({
  modelId: 'base.en',
  phase,
  downloadedBytes: phase === 'installed' ? 100 : 0,
  totalBytes: 100,
  percentage: phase === 'installed' ? 100 : 0,
  selected,
  retryable: phase === 'interrupted'
})

class FakeModels extends EventEmitter {
  public probe: OnboardingModelProbe = { jobs: [], installedCount: 0, activeModelId: null }
  public probeReads = 0

  public async getProbe(): Promise<OnboardingModelProbe> {
    this.probeReads += 1
    return structuredClone(this.probe)
  }

  public setJobs(jobs: readonly ModelInstallJobSnapshot[]): void {
    this.probe = {
      jobs,
      installedCount: jobs.filter((job) => job.phase === 'installed').length,
      activeModelId: jobs.find((job) => job.selected)?.modelId ?? null
    }
  }
}

class FakePermissions {
  public probe: OnboardingPermissionProbe = { ...defaultPermissions }
  public refreshReads = 0
  public unsubscribeCalls = 0
  private listener: (() => void) | null = null

  public refresh(): OnboardingPermissionProbe {
    this.refreshReads += 1
    return { ...this.probe }
  }

  public onProbeChanged(listener: () => void): () => void {
    this.listener = listener
    return () => {
      this.unsubscribeCalls += 1
      this.listener = null
    }
  }

  public emitChanged(): void {
    this.listener?.()
  }
}

class FakeHotkeys {
  public probe: OnboardingHotkeyProbe = { ...defaultHotkeys }
  public probeReads = 0
  public unsubscribeCalls = 0
  private listener: (() => void) | null = null

  public getOnboardingHotkeyProbe(): OnboardingHotkeyProbe {
    this.probeReads += 1
    return structuredClone(this.probe)
  }

  public onHotkeyProbeChanged(listener: () => void): () => void {
    this.listener = listener
    return () => {
      this.unsubscribeCalls += 1
      this.listener = null
    }
  }

  public emitChanged(): void {
    this.listener?.()
  }
}

const createSettings = ({
  semantic = DEFAULT_ONBOARDING_SEMANTIC_STATE,
  keyStatus = 'not-configured'
}: {
  semantic?: OnboardingSemanticState
  keyStatus?: ProviderKeyStatus
} = {}): {
  port: OnboardingSettingsPort
  reads: (keyof Settings)[]
  writes: Array<{ key: keyof Settings; value: unknown }>
  keyStatusReads: number
  currentSemantic: () => OnboardingSemanticState
} => {
  const values = new Map<keyof Settings, unknown>([
    [SettingsKeys.ONBOARDING_SEMANTIC_STATE, structuredClone(semantic)],
    [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, 'base.en']
  ])
  const reads: (keyof Settings)[] = []
  const writes: Array<{ key: keyof Settings; value: unknown }> = []
  let keyStatusReads = 0

  const port: OnboardingSettingsPort = {
    getSetting<K extends keyof Settings>(key: K): Settings[K] {
      reads.push(key)
      return structuredClone(values.get(key)) as Settings[K]
    },
    setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
      const cloned = structuredClone(value)
      values.set(key, cloned)
      writes.push({ key, value: cloned })
    },
    getApiKeyStatus(): ProviderKeyStatus {
      keyStatusReads += 1
      return keyStatus
    }
  }

  return {
    port,
    reads,
    writes,
    get keyStatusReads() {
      return keyStatusReads
    },
    currentSemantic: () =>
      structuredClone(values.get(SettingsKeys.ONBOARDING_SEMANTIC_STATE)) as OnboardingSemanticState
  }
}

const createSubject = ({
  semantic,
  keyStatus,
  jobs = [],
  permissions = defaultPermissions,
  hotkeys = defaultHotkeys
}: {
  semantic?: OnboardingSemanticState
  keyStatus?: ProviderKeyStatus
  jobs?: readonly ModelInstallJobSnapshot[]
  permissions?: OnboardingPermissionProbe
  hotkeys?: OnboardingHotkeyProbe
} = {}): {
  service: OnboardingService
  settings: ReturnType<typeof createSettings>
  models: FakeModels
  permissionPort: FakePermissions
  hotkeyPort: FakeHotkeys
} => {
  const settings = createSettings({ semantic, keyStatus })
  const models = new FakeModels()
  models.setJobs(jobs)
  const permissionPort = new FakePermissions()
  permissionPort.probe = { ...permissions }
  const hotkeyPort = new FakeHotkeys()
  hotkeyPort.probe = structuredClone(hotkeys)
  const service = new OnboardingService({
    settings: settings.port,
    models: models as unknown as OnboardingServiceOptions['models'],
    permissions: permissionPort as unknown as OnboardingServiceOptions['permissions'],
    hotkeys: hotkeyPort as unknown as OnboardingServiceOptions['hotkeys']
  })
  return { service, settings, models, permissionPort, hotkeyPort }
}

test('fresh semantic state resolves to Intro without consulting credential status', async () => {
  const subject = createSubject()

  const snapshot = await subject.service.getSnapshot()

  assert.deepEqual(snapshot.semantic, DEFAULT_ONBOARDING_SEMANTIC_STATE)
  assert.equal(snapshot.credential, 'unchecked')
  assert.deepEqual(snapshot.entry, {
    disposition: 'open',
    screen: 'intro',
    branch: null,
    defaultTryMode: null,
    blockingIssue: null
  })
  assert.deepEqual(subject.settings.reads, [SettingsKeys.ONBOARDING_SEMANTIC_STATE])
  assert.equal(subject.settings.keyStatusReads, 0)
  subject.service.dispose()
})

test('choosing OpenAI persists semantic intent and the supported cloud model', async () => {
  const subject = createSubject({ keyStatus: 'configured' })

  const snapshot = await subject.service.chooseProvider('openai')

  assert.equal(subject.settings.currentSemantic().providerChoice, 'openai')
  assert.deepEqual(subject.settings.writes, [
    {
      key: SettingsKeys.ONBOARDING_SEMANTIC_STATE,
      value: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'openai' }
    },
    { key: SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, value: OPENAI_TRANSCRIPTION_MODEL }
  ])
  assert.equal(snapshot.credential, 'configured')
  assert.deepEqual(snapshot.transcription, {
    choice: 'openai',
    state: 'openai-key-ready',
    selectedModelId: null,
    mayAdvance: true,
    usableNow: true
  })
  subject.service.dispose()
})

test('OpenAI credential metadata maps missing, configured, and unavailable without secret reads', async () => {
  for (const [keyStatus, credential, state, ready] of [
    ['not-configured', 'missing', 'openai-key-missing', false],
    ['configured', 'configured', 'openai-key-ready', true],
    ['unknown', 'unavailable', 'openai-key-unavailable', false]
  ] as const) {
    const subject = createSubject({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'openai' },
      keyStatus
    })

    const snapshot = await subject.service.getSnapshot()

    assert.equal(snapshot.credential, credential)
    assert.equal(snapshot.transcription.state, state)
    assert.equal(snapshot.transcription.mayAdvance, ready)
    assert.equal(snapshot.transcription.usableNow, ready)
    assert.equal(subject.settings.keyStatusReads, 1)
    assert.deepEqual(subject.settings.reads, [SettingsKeys.ONBOARDING_SEMANTIC_STATE])
    subject.service.dispose()
  }
})

test('local model live jobs distinguish selection, background progress, readiness, and interruption', async () => {
  for (const [jobs, state, mayAdvance, usableNow, screen] of [
    [[modelJob('not-installed', false)], 'local-model-missing', false, false, 'choose-model'],
    [[modelJob('queued')], 'local-model-installing', false, false, 'choose-model'],
    [[modelJob('downloading')], 'local-model-installing', false, false, 'choose-model'],
    [[modelJob('verifying')], 'local-model-installing', false, false, 'choose-model'],
    [[modelJob('installing')], 'local-model-installing', false, false, 'choose-model'],
    [[modelJob('installed')], 'local-model-ready', true, true, 'microphone'],
    [[modelJob('interrupted')], 'local-model-failed', false, false, 'choose-model']
  ] as const) {
    const subject = createSubject({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
      jobs
    })

    const snapshot = await subject.service.getSnapshot()

    assert.equal(snapshot.transcription.state, state)
    assert.equal(snapshot.transcription.mayAdvance, mayAdvance)
    assert.equal(snapshot.transcription.usableNow, usableNow)
    assert.equal(snapshot.entry.disposition === 'open' && snapshot.entry.screen, screen)
    subject.service.dispose()
  }
})

test('microphone and Accessibility live probes drive resume screens', async () => {
  const subject = createSubject({
    semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
    jobs: [modelJob('installed')]
  })

  const microphone = await subject.service.getSnapshot()
  assert.equal(microphone.entry.disposition === 'open' && microphone.entry.screen, 'microphone')
  subject.permissionPort.probe = { microphone: 'granted', accessibility: 'not-granted' }
  const insertion = await subject.service.getSnapshot()
  assert.equal(insertion.entry.disposition === 'open' && insertion.entry.screen, 'text-insertion')

  subject.permissionPort.probe = { microphone: 'granted', accessibility: 'ready' }
  const trying = await subject.service.getSnapshot()
  assert.deepEqual(trying.entry, {
    disposition: 'open',
    screen: 'try',
    branch: 'local',
    defaultTryMode: 'insert',
    blockingIssue: null
  })
  subject.service.dispose()
})

test('a Start conflict remains orthogonal to the live resume screen', async () => {
  const subject = createSubject({
    semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
    jobs: [modelJob('installed')],
    permissions: { microphone: 'granted', accessibility: 'not-granted' },
    hotkeys: { ...defaultHotkeys, startUsable: false }
  })

  const snapshot = await subject.service.getSnapshot()

  assert.equal(snapshot.entry.disposition === 'open' && snapshot.entry.screen, 'text-insertion')
  assert.equal(
    snapshot.entry.disposition === 'open' && snapshot.entry.blockingIssue,
    'start-hotkey-conflict'
  )
  subject.service.dispose()
})

test('completion persists only semantic completion and returns the one-time menu-bar hint', async () => {
  for (const [menuBarHintShown, showMenuBarHint] of [
    [false, true],
    [true, false]
  ] as const) {
    const semantic = { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, menuBarHintShown }
    const subject = createSubject({ semantic })

    const result = await subject.service.complete()

    assert.deepEqual(result, { status: 'success', showMenuBarHint })
    assert.deepEqual(subject.settings.writes, [
      {
        key: SettingsKeys.ONBOARDING_SEMANTIC_STATE,
        value: { ...semantic, completed: true }
      }
    ])
    const persisted = subject.settings.writes[0]?.value as Record<string, unknown>
    assert.equal('step' in persisted, false)
    assert.equal('permission' in persisted, false)
    assert.equal('reviewOnly' in persisted, false)
    assert.equal('practiceSkipped' in persisted, false)
    subject.service.dispose()
  }
})

test('completed onboarding stays closed without mutating persisted completion', async () => {
  const semantic = { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, completed: true }
  const subject = createSubject({ semantic })

  const firstSnapshot = await subject.service.getSnapshot()
  const secondSnapshot = await subject.service.getSnapshot()

  assert.deepEqual(firstSnapshot.entry, { disposition: 'closed', reason: 'completed' })
  assert.deepEqual(secondSnapshot.entry, { disposition: 'closed', reason: 'completed' })
  assert.equal(subject.settings.currentSemantic().completed, true)
  assert.deepEqual(subject.settings.writes, [])
  subject.service.dispose()
})

test('dependency changes coalesce snapshots and dispose removes every subscription', async () => {
  const subject = createSubject()
  const changed = once(subject.service, 'changed')

  subject.permissionPort.emitChanged()
  subject.hotkeyPort.emitChanged()
  subject.models.emit('changed')
  const [snapshot] = await changed

  assert.equal((snapshot as { entry: { disposition: string } }).entry.disposition, 'open')
  assert.equal(subject.models.probeReads, 1)
  assert.equal(subject.permissionPort.refreshReads, 1)
  assert.equal(subject.hotkeyPort.probeReads, 1)

  subject.service.dispose()
  assert.equal(subject.permissionPort.unsubscribeCalls, 1)
  assert.equal(subject.hotkeyPort.unsubscribeCalls, 1)
  assert.equal(subject.models.listenerCount('changed'), 0)

  subject.permissionPort.emitChanged()
  subject.hotkeyPort.emitChanged()
  subject.models.emit('changed')
  await waitForImmediate()
  assert.equal(subject.models.probeReads, 1)
})
