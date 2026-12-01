import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'

import { SettingsKeys } from '../src/common/ipcEvents.ts'
import { AiProviderManager } from '../src/main/features/settings/AiProviderManager.ts'
import {
  SettingsService,
  type SettingsStore
} from '../src/main/features/settings/SettingsService.ts'
import type { Settings } from '../src/main/features/settings/Settings.ts'
import { OpenAiTranscriptionProvider } from '../src/main/features/transcription/providers/OpenAiTranscriptionProvider.ts'
import { TranscriptionProviderFailure } from '../src/main/features/transcription/providers/ITranscriptionProvider.ts'
import {
  SecureStorageService,
  type KeychainPort
} from '../src/main/services/SecureStorageService.ts'
import type { IAiEditingProvider } from '../src/common/types/aiProviders.ts'
import { API_KEY_NAMES } from '../src/common/constants.ts'
import { MAX_HISTORY_TEXT_LENGTH } from '../src/common/rendererPayloadValidation.ts'

const createStore = (initial: Partial<Settings>): SettingsStore => {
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

const createKeychain = (): { storage: SecureStorageService; reads: () => number } => {
  let readCount = 0
  const keychain: KeychainPort = {
    async setPassword() {
      return undefined
    },
    async getPassword() {
      readCount += 1
      throw new Error('Keychain must not be opened for discovery')
    },
    async deletePassword() {
      return false
    }
  }
  return { storage: new SecureStorageService(keychain), reads: () => readCount }
}

test('legacy provider selection and status canonicalize to OpenAI without a Keychain read', async () => {
  const { storage, reads } = createKeychain()
  const settings = new SettingsService(storage, {
    store: createStore({
      [SettingsKeys.ACTIVE_AI_PROVIDER]: 'google',
      [SettingsKeys.API_KEY_STATUS]: { openai: 'configured', google: 'configured' }
    } as unknown as Partial<Settings>)
  })
  await settings.init()

  assert.equal(settings.getSetting(SettingsKeys.ACTIVE_AI_PROVIDER), 'openai')
  assert.equal(settings.getApiKeyStatus('openai'), 'configured')
  assert.deepEqual(settings.getSetting(SettingsKeys.API_KEY_STATUS), { openai: 'configured' })
  assert.equal(reads(), 0)
})

test('cloud model discovery is a capability roster and never probes the Keychain', async () => {
  const { storage, reads } = createKeychain()
  const provider = new OpenAiTranscriptionProvider({
    getApiKey: (key) => storage.getSecret(key)
  })

  assert.deepEqual(await provider.getAvailableModels(), [
    {
      id: 'gpt-transcribe',
      name: 'GPT Transcribe (Cloud)',
      provider: 'openai',
      description: 'Recommended high-accuracy transcription for recorded audio',
      available: true,
      credentialStatus: 'unknown'
    }
  ])
  assert.equal(reads(), 0)
})

test('an actual cloud transcription attempt reads through SettingsService and updates metadata', async () => {
  let reads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      reads += 1
      return 'fixture-key'
    },
    async deletePassword() {
      return false
    }
  })
  const settings = new SettingsService(storage, { store: createStore({}) })
  await settings.init()
  const provider = new OpenAiTranscriptionProvider(settings)

  await assert.rejects(provider.transcribe('fixture.wav'), /ENOENT/)
  assert.equal(reads, 1)
  assert.equal(settings.getApiKeyStatus('openai'), 'configured')
})

test('cloud transcription maps upstream failures to finite recovery codes', async () => {
  const audioPath = resolve(import.meta.dirname, 'fixtures/audio/known.wav')
  const cases = [
    [{ status: 401, message: 'raw credential payload' }, 'AUTH'],
    [{ code: 'insufficient_quota', message: 'raw billing payload' }, 'BILLING'],
    [{ name: 'APIConnectionError', message: 'private network endpoint' }, 'NETWORK'],
    [{ name: 'APIConnectionTimeoutError', message: 'private request body' }, 'TIMEOUT'],
    [{ status: 503, message: 'private upstream response' }, 'UNAVAILABLE']
  ] as const

  for (const [upstream, expectedCode] of cases) {
    const provider = new OpenAiTranscriptionProvider(
      { getApiKey: async () => 'fixture-key' },
      {
        request: async () => {
          throw upstream
        }
      }
    )
    await assert.rejects(provider.transcribe(audioPath), (error: unknown) => {
      assert.equal(error instanceof TranscriptionProviderFailure, true)
      assert.equal((error as TranscriptionProviderFailure).code, expectedCode)
      assert.doesNotMatch((error as Error).message, /raw|private|fixture-key/i)
      return true
    })
  }
})

test('cloud transcription enforces the shared transcript limit through a finite provider failure', async () => {
  const audioPath = resolve(import.meta.dirname, 'fixtures/audio/known.wav')
  const exact = new OpenAiTranscriptionProvider(
    { getApiKey: async () => 'fixture-key' },
    { request: async () => 'x'.repeat(MAX_HISTORY_TEXT_LENGTH) }
  )
  assert.equal((await exact.transcribe(audioPath)).length, MAX_HISTORY_TEXT_LENGTH)

  const oversized = new OpenAiTranscriptionProvider(
    { getApiKey: async () => 'fixture-key' },
    { request: async () => 'x'.repeat(MAX_HISTORY_TEXT_LENGTH + 1) }
  )
  await assert.rejects(oversized.transcribe(audioPath), (error: unknown) => {
    assert.equal(error instanceof TranscriptionProviderFailure, true)
    assert.equal((error as TranscriptionProviderFailure).code, 'UNAVAILABLE')
    assert.doesNotMatch((error as Error).message, /fixture-key|result is invalid/i)
    return true
  })

  const malformed = new OpenAiTranscriptionProvider(
    { getApiKey: async () => 'fixture-key' },
    { request: async () => 42 as never }
  )
  await assert.rejects(malformed.transcribe(audioPath), (error: unknown) => {
    assert.equal(error instanceof TranscriptionProviderFailure, true)
    assert.equal((error as TranscriptionProviderFailure).code, 'UNAVAILABLE')
    assert.doesNotMatch((error as Error).message, /fixture-key|result is invalid/i)
    return true
  })
})

test('fake OpenAI invalid-key retry succeeds only after explicit verification and save', async () => {
  let attempts = 0
  let writes = 0
  const storage = new SecureStorageService({
    async setPassword(_service, _account, value) {
      assert.equal(value, 'valid-key')
      writes += 1
    },
    async getPassword() {
      throw new Error('Verification must use the supplied key, not read Keychain')
    },
    async deletePassword() {
      return false
    }
  })
  const settings = new SettingsService(storage, { store: createStore({}) })
  await settings.init()
  const fakeOpenAi: IAiEditingProvider = {
    type: 'openai',
    async applyPrompt(text) {
      return text
    },
    async verifyApiKey(key) {
      attempts += 1
      return key === 'valid-key'
    }
  }
  const manager = new AiProviderManager(settings, storage, {
    providers: [['openai', fakeOpenAi]]
  })

  assert.equal(await manager.verifyApiKey('openai', 'invalid-key'), false)
  assert.equal(settings.getApiKeyStatus('openai'), 'not-configured')
  assert.equal(writes, 0)
  assert.equal(await manager.verifyApiKey('openai', 'valid-key'), true)
  await settings.saveApiKey(API_KEY_NAMES.openai, 'valid-key')
  assert.equal(settings.getApiKeyStatus('openai'), 'configured')
  assert.equal(attempts, 2)
  assert.equal(writes, 1)
})

test('a first-run profile reports no key instead of an unchecked one', async () => {
  const { storage, reads } = createKeychain()

  const fresh = new SettingsService(storage, { store: createStore({}) })
  await fresh.init()
  assert.equal(fresh.getApiKeyStatus('openai'), 'not-configured')

  // A profile written before this metadata existed may still hold a key that
  // cannot be seen without opening the Keychain, so it stays unknown and
  // Settings offers to remove it rather than claiming there is nothing there.
  const legacy = new SettingsService(storage, {
    store: createStore({ [SettingsKeys.ACTIVE_AI_PROVIDER]: 'openai' })
  })
  await legacy.init()
  assert.equal(legacy.getApiKeyStatus('openai'), 'unknown')

  assert.equal(reads(), 0)
})
