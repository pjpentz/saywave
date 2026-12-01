import assert from 'node:assert/strict'
import { posix, resolve, win32 } from 'node:path'
import test from 'node:test'
import { clipboard, ipcMain } from 'electron'

import { IpcChannels, SettingsKeys } from '../src/common/ipcEvents.ts'
import {
  SettingsService,
  type SettingsStore
} from '../src/main/features/settings/SettingsService.ts'
import type { Settings } from '../src/main/features/settings/Settings.ts'
import { SecureStorageService } from '../src/main/services/SecureStorageService.ts'
import type { InstalledModel } from '../src/main/services/ModelFileService.ts'
import {
  ReadinessService,
  type PassivePermissionReadinessPort,
  type ReadinessModelsPort,
  type ReadinessSettingsPort
} from '../src/main/features/readiness/ReadinessService.ts'
import { ReadinessIpcHandlers } from '../src/main/features/readiness/ReadinessIpcHandlers.ts'
import { OnboardingIpcHandlers } from '../src/main/features/readiness/OnboardingIpcHandlers.ts'
import {
  isFixturePathContained,
  SetupFixtureDiagnostic
} from '../src/main/features/readiness/SetupFixtureDiagnostic.ts'
import { AudioService } from '../src/main/features/transcription/AudioService.ts'
import { toTranscriptionRecoveryResponse } from '../src/main/features/transcription/TranscriptionRecovery.ts'
import { TranscriptionProviderFailure } from '../src/main/features/transcription/providers/ITranscriptionProvider.ts'

const settings = (
  values: Partial<Settings> = {},
  keyStatus: 'configured' | 'not-configured' | 'unknown' = 'unknown'
): ReadinessSettingsPort => {
  const current: Record<string, unknown> = {
    [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: 'base.en',
    [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: null,
    [SettingsKeys.PROMPTS]: [],
    [SettingsKeys.USER_SELECTED_MODEL]: 'gpt-6-luna',
    [SettingsKeys.HOTKEY_START]: 'Option+Space',
    [SettingsKeys.HOTKEY_STOP_EDIT]: 'Shift+Space',
    [SettingsKeys.HOTKEY_CANCEL]: 'Escape',
    ...values
  }
  return {
    getSetting: ((key: string) => current[key]) as ReadinessSettingsPort['getSetting'],
    setSetting: ((key: string, value: unknown) => {
      current[key] = value
    }) as ReadinessSettingsPort['setSetting'],
    getApiKeyStatus: () => keyStatus
  }
}

const model = (id: string, type: 'whisper', isValid = true): InstalledModel => ({
  id,
  name: id,
  filePath: `/temporary/${id}`,
  fileSize: 1,
  isValid,
  type
})

const memoryStore = (initial: Partial<Settings> = {}): SettingsStore => {
  const values: Record<string, unknown> = { ...initial }
  return {
    get(key, defaultValue) {
      return (key in values ? values[key] : defaultValue) as Settings[typeof key]
    },
    set(key, value) {
      values[key] = structuredClone(value)
    },
    get store() {
      return structuredClone(values) as Settings
    }
  }
}

const createService = ({
  settingsPort = settings(),
  models = [],
  microphone = 'not-determined' as const,
  accessibility = 'not-granted' as const
}: {
  settingsPort?: ReadinessSettingsPort
  models?: InstalledModel[]
  microphone?: import('../src/common/types/onboarding.ts').MicrophonePermissionState
  accessibility?: import('../src/common/types/onboarding.ts').AccessibilityPermissionState
} = {}): {
  service: ReadinessService
  getPermissionProbeReads: () => number
} => {
  let permissionProbeReads = 0
  const modelsPort: ReadinessModelsPort = {
    async getInstalledModels() {
      return models
    }
  }
  const permissions: PassivePermissionReadinessPort = {
    getProbe() {
      permissionProbeReads += 1
      return { microphone, accessibility }
    }
  }
  return {
    service: new ReadinessService({ settings: settingsPort, models: modelsPort, permissions }),
    getPermissionProbeReads: () => permissionProbeReads
  }
}

interface NodeTestIpcMain {
  __handlers: Map<string, unknown>
  __reset(): void
}

const testIpcMain = ipcMain as unknown as NodeTestIpcMain

test('fresh readiness is non-secret and has no refinement selected', async () => {
  const settingsPort = settings()
  const { service, getPermissionProbeReads } = createService({ settingsPort })

  const snapshot = await service.getSnapshot('review')
  assert.deepEqual(snapshot.transcription, {
    provider: 'local',
    modelId: 'base.en',
    usable: false,
    state: 'model-missing',
    message: 'Install the selected local Whisper model before recording locally.'
  })
  assert.equal(snapshot.refinement.provider, 'none')
  assert.equal(snapshot.refinement.usable, true)
  assert.equal(snapshot.accessibility, 'not-checked')
  assert.equal(getPermissionProbeReads(), 1)
})

test('fixture diagnostic IPC is registered only when the E2E-only diagnostic is injected', () => {
  const authorizer = { assertTrustedRenderer: () => undefined }
  testIpcMain.__reset()

  const normalHandlers = new ReadinessIpcHandlers({} as ReadinessService, authorizer)
  normalHandlers.register()
  assert.ok(testIpcMain.__handlers.has(IpcChannels.GET_READINESS))
  assert.equal(testIpcMain.__handlers.has(IpcChannels.RUN_SETUP_FIXTURE_TEST), false)
  normalHandlers.dispose()

  const e2eHandlers = new ReadinessIpcHandlers(
    {} as ReadinessService,
    authorizer,
    {} as SetupFixtureDiagnostic
  )
  e2eHandlers.register()
  assert.ok(testIpcMain.__handlers.has(IpcChannels.RUN_SETUP_FIXTURE_TEST))
  e2eHandlers.dispose()
  assert.equal(testIpcMain.__handlers.has(IpcChannels.RUN_SETUP_FIXTURE_TEST), false)
})

test('Node Electron stub provides a stateful named clipboard import', () => {
  clipboard.writeText('fixture-safe clipboard value')
  assert.equal(clipboard.readText(), 'fixture-safe clipboard value')
})

test('readiness reports the exact selected local model state without a fallback', async () => {
  const { service } = createService({
    models: [model('small.en', 'whisper'), model('base.en', 'whisper', false)]
  })
  const snapshot = await service.getSnapshot('review')
  assert.equal(snapshot.transcription.modelId, 'base.en')
  assert.equal(snapshot.transcription.state, 'model-invalid')
  assert.equal(snapshot.recommendedAction, 'install-local-model')
})

test('an unusable local selection names cloud only when a key is already configured', async () => {
  const withKey = createService({ settingsPort: settings({}, 'configured') }).service
  const withKeySnapshot = await withKey.getSnapshot('review')
  assert.equal(withKeySnapshot.recommendedAction, 'install-local-model')
  assert.match(withKeySnapshot.recommendedMessage, /GPT Transcribe \(cloud\)/)
  // The selection itself is never rewritten to cloud: guidance only tells the user it is an option.
  assert.equal(withKeySnapshot.transcription.provider, 'local')
  assert.equal(withKeySnapshot.transcription.modelId, 'base.en')

  const withoutKey = createService({ settingsPort: settings({}, 'not-configured') }).service
  const withoutKeySnapshot = await withoutKey.getSnapshot('review')
  assert.equal(withoutKeySnapshot.recommendedAction, 'install-local-model')
  assert.equal(
    withoutKeySnapshot.recommendedMessage,
    'Install the selected local Whisper model to continue.'
  )
})

test('OpenAI readiness uses only tri-state metadata', async () => {
  const cloud = createService({
    settingsPort: settings(
      { [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: 'gpt-transcribe' },
      'unknown'
    )
  }).service
  const cloudSnapshot = await cloud.getSnapshot('review')
  assert.equal(cloudSnapshot.transcription.state, 'credential-unknown')
  assert.equal(cloudSnapshot.transcription.usable, false)
})

test('OpenAI transcription metadata covers missing, unknown, and configured states without fallback', async () => {
  for (const [keyStatus, state, usable] of [
    ['not-configured', 'credential-missing', false],
    ['unknown', 'credential-unknown', false],
    ['configured', 'ready', true]
  ] as const) {
    const service = createService({
      settingsPort: settings(
        { [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: 'gpt-transcribe' },
        keyStatus
      ),
      models: [model('base.en', 'whisper')]
    }).service
    const snapshot = await service.getSnapshot('review')
    assert.equal(snapshot.transcription.state, state)
    assert.equal(snapshot.transcription.usable, usable)
    assert.equal(snapshot.transcription.modelId, 'gpt-transcribe')
  }
})

test('every refinement choice reports OpenAI credential states truthfully', async () => {
  const noRefinement = await createService().service.getSnapshot('review')
  assert.equal(noRefinement.refinement.provider, 'none')
  assert.equal(noRefinement.refinement.usable, true)

  for (const [keyStatus, state, usable] of [
    ['not-configured', 'credential-missing', false],
    ['unknown', 'credential-unknown', false],
    ['configured', 'ready', true]
  ] as const) {
    const snapshot = await createService({
      settingsPort: settings({ [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: 'notes' }, keyStatus)
    }).service.getSnapshot('review')
    assert.equal(snapshot.refinement.provider, 'openai')
    assert.equal(snapshot.refinement.state, state)
    assert.equal(snapshot.refinement.usable, usable)
  }
})

test('refinement readiness reports the active transform model with a legacy default', async () => {
  // The model is a per-transform setting: readiness must echo the active prompt's
  // own model, not any retired global selection.
  const withModel = await createService({
    settingsPort: settings(
      {
        [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: 'notes',
        [SettingsKeys.PROMPTS]: [
          {
            id: 'notes',
            name: 'Notes',
            text: 'Tidy',
            applyAutomatically: false,
            model: 'gpt-6-sol'
          }
        ]
      },
      'configured'
    )
  }).service.getSnapshot('review')
  assert.equal(withModel.refinement.provider, 'openai')
  assert.equal(withModel.refinement.modelId, 'gpt-6-sol')

  // A prompt stored before the model field existed runs with the default model.
  const legacy = await createService({
    settingsPort: settings(
      {
        [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: 'notes',
        [SettingsKeys.PROMPTS]: [
          { id: 'notes', name: 'Notes', text: 'Tidy', applyAutomatically: false }
        ]
      },
      'configured'
    )
  }).service.getSnapshot('review')
  assert.equal(legacy.refinement.modelId, 'gpt-6-luna')

  const noTransform = await createService().service.getSnapshot('review')
  assert.equal(noTransform.refinement.provider, 'none')
  assert.equal(noTransform.refinement.modelId, null)
})

test('a stale prompt-selected local model heals to a working transform state without Keychain reads', async () => {
  let secretReads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      secretReads += 1
      throw new Error('Settings initialization must not read Keychain')
    },
    async deletePassword() {
      return false
    }
  })

  for (const [keyStatus, expectedProvider, expectedPromptId, expectedModelId] of [
    ['configured', 'openai', 'notes', 'gpt-6-luna'],
    ['not-configured', 'none', null, null]
  ] as const) {
    const actualSettings = new SettingsService(storage, {
      store: memoryStore({
        [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: 'notes',
        [SettingsKeys.USER_SELECTED_PROMPT_ID]: 'notes',
        [SettingsKeys.USER_SELECTED_MODEL]: 'llama-3.2-3b-instruct-q5',
        [SettingsKeys.ACTIVE_AI_PROVIDER]: 'local-llm' as never,
        [SettingsKeys.API_KEY_STATUS]: { openai: keyStatus }
      })
    })
    await actualSettings.init()
    const snapshot = await createService({ settingsPort: actualSettings }).service.getSnapshot(
      'review'
    )

    assert.equal(
      actualSettings.getSetting(SettingsKeys.USER_SELECTED_MODEL),
      expectedModelId ?? 'gpt-6-luna'
    )
    assert.equal(actualSettings.getSetting(SettingsKeys.ACTIVE_AI_PROVIDER), 'openai')
    assert.equal(actualSettings.getSetting(SettingsKeys.USER_SELECTED_PROMPT_ID), expectedPromptId)
    assert.equal(
      actualSettings.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID),
      expectedPromptId
    )
    assert.equal(snapshot.refinement.provider, expectedProvider)
    assert.equal(snapshot.refinement.modelId, expectedModelId)
    assert.equal(snapshot.refinement.state, 'ready')
    assert.equal(snapshot.refinement.usable, true)
  }
  assert.equal(secretReads, 0)
})

test('a stale local model with malformed or absent credential metadata persists No transform', async () => {
  let secretReads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      secretReads += 1
      throw new Error('Settings initialization must not read Keychain')
    },
    async deletePassword() {
      return false
    }
  })

  for (const credentialMetadata of [{ openai: 'malformed' }, undefined] as const) {
    const initial: Partial<Settings> = {
      [SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID]: 'notes',
      [SettingsKeys.USER_SELECTED_PROMPT_ID]: 'notes',
      [SettingsKeys.USER_SELECTED_MODEL]: 'llama-3.2-3b-instruct-q5',
      [SettingsKeys.ACTIVE_AI_PROVIDER]: 'local-llm' as never
    }
    if (credentialMetadata) {
      initial[SettingsKeys.API_KEY_STATUS] =
        credentialMetadata as Settings[SettingsKeys.API_KEY_STATUS]
    }
    const actualSettings = new SettingsService(storage, { store: memoryStore(initial) })
    await actualSettings.init()
    const snapshot = await createService({ settingsPort: actualSettings }).service.getSnapshot(
      'review'
    )

    assert.equal(actualSettings.getSetting(SettingsKeys.USER_SELECTED_MODEL), 'gpt-6-luna')
    assert.equal(actualSettings.getSetting(SettingsKeys.ACTIVE_AI_PROVIDER), 'openai')
    assert.equal(actualSettings.getSetting(SettingsKeys.USER_SELECTED_PROMPT_ID), null)
    assert.equal(actualSettings.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID), null)
    assert.equal(snapshot.refinement.provider, 'none')
    assert.equal(snapshot.refinement.modelId, null)
    assert.equal(snapshot.refinement.usable, true)
  }
  assert.equal(secretReads, 0)
})

test('passive readiness and model discovery never read Keychain secrets', async () => {
  let secretReads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      secretReads += 1
      throw new Error('Readiness must not open Keychain')
    },
    async deletePassword() {
      return false
    }
  })
  const actualSettings = new SettingsService(storage, {
    store: memoryStore({ [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: 'gpt-transcribe' })
  })
  await actualSettings.init()
  const { service } = createService({ settingsPort: actualSettings })

  assert.equal((await service.getSnapshot('review')).transcription.state, 'credential-unknown')
  assert.equal(secretReads, 0)
})

test('Review consumes cached permission state without making Accessibility a requirement', async () => {
  const { service, getPermissionProbeReads } = createService({
    models: [model('base.en', 'whisper')],
    microphone: 'granted'
  })
  const review = await service.getSnapshot('review')
  assert.equal(review.accessibility, 'not-checked')
  assert.equal(review.recommendedAction, 'none')
  assert.equal(getPermissionProbeReads(), 1)
  const insert = await service.getSnapshot('insert')
  assert.equal(insert.accessibility, 'not-ready')
  assert.equal(insert.recommendedAction, 'enable-accessibility')
  assert.equal(getPermissionProbeReads(), 2)
})

test('denied microphone remains actionable while Review avoids Accessibility entirely', async () => {
  const { service, getPermissionProbeReads } = createService({
    models: [model('base.en', 'whisper')],
    microphone: 'denied'
  })
  const snapshot = await service.getSnapshot('review')
  assert.equal(snapshot.microphone, 'denied')
  assert.equal(snapshot.recommendedAction, 'allow-microphone')
  assert.equal(snapshot.accessibility, 'not-checked')
  assert.equal(getPermissionProbeReads(), 1)
})

test('readiness IPC no longer registers legacy state, permission, or practice surfaces', () => {
  const authorizer = { assertTrustedRenderer: () => undefined }
  testIpcMain.__reset()
  const handlers = new ReadinessIpcHandlers({} as ReadinessService, authorizer)
  handlers.register()

  for (const legacyChannel of [
    'set-onboarding-state',
    'request-onboarding-permission',
    'open-permission-settings',
    'start-onboarding-practice'
  ]) {
    assert.equal(testIpcMain.__handlers.has(legacyChannel), false)
  }
  handlers.dispose()
})

const createOnboardingIpcHarness = (
  rejectEditor = false
): {
  subject: OnboardingIpcHandlers
  getEditorGuardCalls: () => number
  getRecoveryGuardCalls: () => number
  getRecoveryCalls: () => string[]
  getDismissals: () => number
} => {
  let editorGuardCalls = 0
  let recoveryGuardCalls = 0
  let dismissals = 0
  const recoveryCalls: string[] = []
  const onboardingService = {
    on: () => undefined,
    off: () => undefined,
    shouldShowReviewInsertOffer: () => true,
    dismissReviewInsertOffer: () => {
      dismissals += 1
    }
  }
  const permissionService = {
    async openSystemSettings(kind: string) {
      recoveryCalls.push(kind)
      return { status: 'success' as const }
    }
  }
  const windowManager = {
    assertTrustedEditorRenderer: () => {
      editorGuardCalls += 1
      if (rejectEditor) throw new Error('Unauthorized renderer')
    },
    assertTrustedFullAppOrEditorRenderer: () => {
      recoveryGuardCalls += 1
    }
  }
  const subject = new OnboardingIpcHandlers(
    onboardingService as never,
    permissionService as never,
    {} as never,
    windowManager as never,
    {} as never,
    {} as never
  )
  return {
    subject,
    getEditorGuardCalls: () => editorGuardCalls,
    getRecoveryGuardCalls: () => recoveryGuardCalls,
    getRecoveryCalls: () => recoveryCalls,
    getDismissals: () => dismissals
  }
}

test('Review offer state is available only through the exact Review-window guard', async () => {
  const harness = createOnboardingIpcHarness()
  testIpcMain.__reset()
  harness.subject.register()

  const getOffer = testIpcMain.__handlers.get(IpcChannels.GET_REVIEW_INSERT_OFFER) as (
    event: unknown
  ) => Promise<{ show: boolean }>
  const dismissOffer = testIpcMain.__handlers.get(IpcChannels.DISMISS_REVIEW_INSERT_OFFER) as (
    event: unknown
  ) => Promise<{ status: string }>
  assert.deepEqual(await getOffer({}), { show: true })
  assert.deepEqual(await dismissOffer({}), { status: 'success' })
  assert.equal(harness.getEditorGuardCalls(), 2)
  assert.equal(harness.getDismissals(), 1)

  harness.subject.dispose()
})

test('Review offer does not expose state when the Review-window guard rejects the sender', async () => {
  const harness = createOnboardingIpcHarness(true)
  testIpcMain.__reset()
  harness.subject.register()

  const getOffer = testIpcMain.__handlers.get(IpcChannels.GET_REVIEW_INSERT_OFFER) as (
    event: unknown
  ) => { show: boolean }
  const dismissOffer = testIpcMain.__handlers.get(IpcChannels.DISMISS_REVIEW_INSERT_OFFER) as (
    event: unknown
  ) => { status: string }
  assert.throws(() => getOffer({}), /Unauthorized renderer/)
  assert.throws(() => dismissOffer({}), /Unauthorized renderer/)
  assert.equal(harness.getEditorGuardCalls(), 2)
  assert.equal(harness.getDismissals(), 0)

  harness.subject.dispose()
})

test('Settings and Review recovery use one passive permission-service route', async () => {
  const harness = createOnboardingIpcHarness()
  testIpcMain.__reset()
  harness.subject.register()

  const openRecovery = testIpcMain.__handlers.get(
    IpcChannels.OPEN_PERMISSION_RECOVERY_SETTINGS
  ) as (event: unknown, kind: unknown) => Promise<{ status: string; code?: string }>
  assert.deepEqual(await openRecovery({}, 'accessibility'), { status: 'success' })
  assert.deepEqual(await openRecovery({}, 'microphone'), { status: 'success' })
  assert.deepEqual(await openRecovery({}, 'invalid'), {
    status: 'error',
    code: 'OPEN_SETTINGS_FAILED',
    message: 'That permission is unavailable.'
  })
  assert.equal(harness.getRecoveryGuardCalls(), 3)
  assert.deepEqual(harness.getRecoveryCalls(), ['accessibility', 'microphone'])

  harness.subject.dispose()
})

test('structured session recovery stays finite and never exposes raw provider details', () => {
  const cases = [
    [new Error('selected local model is not available at /private/model.bin'), 'MODEL_NOT_FOUND'],
    [new Error('OpenAI API key not configured: sk-secret'), 'TRANSCRIPTION_FAILED'],
    [new TranscriptionProviderFailure('AUTH'), 'PROVIDER_AUTH'],
    [new TranscriptionProviderFailure('BILLING'), 'PROVIDER_BILLING'],
    [new TranscriptionProviderFailure('NETWORK'), 'PROVIDER_NETWORK'],
    [new TranscriptionProviderFailure('TIMEOUT'), 'PROVIDER_TIMEOUT'],
    [new TranscriptionProviderFailure('UNAVAILABLE'), 'TRANSCRIPTION_FAILED'],
    [new Error('robot paste not permitted by accessibility'), 'INSERT_FAILED'],
    [new Error('upstream body included private transcript'), 'TRANSCRIPTION_FAILED']
  ] as const

  for (const [error, expectedCode] of cases) {
    const response = toTranscriptionRecoveryResponse(error)
    assert.equal(response.code, expectedCode)
    assert.equal(response.errorDetails, undefined)
    assert.doesNotMatch(response.message, /\/private\/model\.bin|sk-secret|upstream body included/i)
  }

  // Removing the last local model leaves the selection unroutable. That must read as model
  // guidance naming both remaining paths, not as a generic transcription failure.
  const unavailable = toTranscriptionRecoveryResponse(
    new Error('The selected transcription model is not available.')
  )
  assert.equal(unavailable.code, 'MODEL_NOT_FOUND')
  assert.match(unavailable.message, /Install a local model, or choose GPT Transcribe \(cloud\)/)
})

test('fixed setup fixture is checksum-verified and locally audio-processed without renderer input', async () => {
  const diagnostic = new SetupFixtureDiagnostic(
    resolve(import.meta.dirname, 'fixtures/audio'),
    new AudioService()
  )

  assert.deepEqual(await diagnostic.run(), {
    success: true,
    message:
      'The fixed fixture recording passed local audio processing without using your microphone or a cloud provider.',
    expectedText: 'Saywave fixture audio confirms the recording boundary.'
  })
})

test('fixture path containment is separator-safe for POSIX and Windows paths', () => {
  const posixPort = {
    relative: posix.relative,
    isAbsolute: posix.isAbsolute,
    separator: posix.sep
  }
  const windowsPort = {
    relative: win32.relative,
    isAbsolute: win32.isAbsolute,
    separator: win32.sep
  }
  assert.equal(
    isFixturePathContained('/fixtures/audio', '/fixtures/audio/known.wav', posixPort),
    true
  )
  assert.equal(
    isFixturePathContained('/fixtures/audio', '/fixtures/audio-copy/known.wav', posixPort),
    false
  )
  assert.equal(
    isFixturePathContained('C:\\fixtures\\audio', 'C:\\fixtures\\audio\\known.wav', windowsPort),
    true
  )
  assert.equal(
    isFixturePathContained(
      'C:\\fixtures\\audio',
      'C:\\fixtures\\audio-copy\\known.wav',
      windowsPort
    ),
    false
  )
})
