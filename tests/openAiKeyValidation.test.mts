import assert from 'node:assert/strict'
import test from 'node:test'

import { OPENAI_REFINEMENT_MODELS, OPENAI_TRANSCRIPTION_MODEL } from '../src/common/constants.ts'
import { SettingsKeys } from '../src/common/ipcEvents.ts'
import { AiProviderManager } from '../src/main/features/settings/AiProviderManager.ts'
import { SettingsOpenAiCredentialService } from '../src/main/features/settings/SettingsOpenAiCredentialService.ts'
import {
  SettingsService,
  type SettingsStore
} from '../src/main/features/settings/SettingsService.ts'
import type { Settings } from '../src/main/features/settings/Settings.ts'
import {
  OpenAiProvider,
  classifyOpenAiValidationError,
  type OpenAiRefinementRequest
} from '../src/main/features/settings/providers/OpenAiProvider.ts'
import { SecureStorageService } from '../src/main/services/SecureStorageService.ts'

const memoryStore = (): SettingsStore => {
  const values: Record<string, unknown> = {}
  return {
    get(key, fallback) {
      return (key in values ? values[key] : fallback) as Settings[typeof key]
    },
    set(key, value) {
      values[key] = structuredClone(value)
    },
    get store() {
      return structuredClone(values) as Settings
    }
  }
}

test('OpenAI validation classifies finite SDK failures without retaining upstream text', () => {
  const cases = [
    [{ status: 401, message: 'sk-secret was rejected' }, 'INVALID_KEY'],
    [{ status: 402, message: 'private billing response' }, 'BILLING_ERROR'],
    [{ status: 429, code: 'insufficient_quota' }, 'BILLING_ERROR'],
    [{ name: 'APIConnectionError', code: 'ENOTFOUND' }, 'NO_NETWORK'],
    [{ name: 'APIConnectionTimeoutError' }, 'TIMEOUT'],
    // A header the runtime refuses to build never reaches OpenAI: the key is at fault, not the service.
    [
      new TypeError('Cannot convert argument to a ByteString because the character at index 12'),
      'INVALID_KEY'
    ],
    [{ name: 'TypeError', message: 'Header value must be a valid HTTP token' }, 'INVALID_KEY'],
    [{ code: 'ERR_INVALID_CHAR' }, 'INVALID_KEY'],
    [{ status: 503, message: 'raw upstream body' }, 'PROVIDER_UNAVAILABLE']
  ] as const

  for (const [error, expected] of cases) {
    assert.equal(classifyOpenAiValidationError(error), expected)
  }
})

test('a key whose shape no request can carry is rejected in main before any call', async () => {
  const attempted: string[] = []
  const provider = new OpenAiProvider({
    validationClientFactory: (apiKey) => {
      attempted.push(apiKey)
      return { listModels: () => Promise.resolve() }
    }
  })

  for (const malformed of [
    '',
    '   ',
    'sk-ab\u201Ccd',
    'sk-ab cd',
    'sk-caf\u00E9',
    'sk-ab\u0000cd'
  ]) {
    await assert.rejects(provider.validateApiKey(malformed), (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'INVALID_KEY')
      assert.doesNotMatch((error as Error).message, /sk-/)
      return true
    })
    assert.equal(await provider.verifyApiKey(malformed), false)
  }
  assert.deepEqual(attempted, [])
})

test('a whitespace-padded key is trimmed once, then validated and stored as the trimmed key', async () => {
  const attempted: string[] = []
  const writes: string[] = []
  const storage = new SecureStorageService({
    async setPassword(_service, _account, value) {
      writes.push(value)
    },
    async getPassword() {
      throw new Error('No Keychain read is needed for supplied-key validation')
    },
    async deletePassword() {
      return false
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  const provider = new OpenAiProvider({
    validationClientFactory: (apiKey) => {
      attempted.push(apiKey)
      return { listModels: () => Promise.resolve() }
    }
  })
  const manager = new AiProviderManager(settings, storage, {
    providers: [['openai', provider]]
  })

  assert.deepEqual(await manager.validateAndStoreOpenAiKey('  sk-padded-key\n'), {
    status: 'success'
  })
  assert.deepEqual(attempted, ['sk-padded-key'])
  assert.deepEqual(writes, ['sk-padded-key'])
})

test('a malformed key is reported as invalid rather than as an unavailable provider', async () => {
  const storage = new SecureStorageService({
    async setPassword() {
      throw new Error('A malformed key must never be stored')
    },
    async getPassword() {
      throw new Error('No Keychain read is needed for supplied-key validation')
    },
    async deletePassword() {
      return false
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  const manager = new AiProviderManager(settings, storage, {
    providers: [
      [
        'openai',
        new OpenAiProvider({
          validationClientFactory: () => ({
            listModels() {
              throw new TypeError('Cannot convert argument to a ByteString')
            }
          })
        })
      ]
    ]
  })

  const result = await manager.validateAndSaveOpenAiKey('sk-ab\u201Ccd')
  assert.equal(result.status, 'error')
  assert.equal(result.status === 'error' && result.code, 'INVALID_KEY')
  assert.doesNotMatch(result.status === 'error' ? result.message : '', /sk-|\u201C/)
  assert.notEqual(settings.getApiKeyStatus('openai'), 'configured')
})

test('OpenAI provider uses a bounded non-billable model-list validation call', async () => {
  let receivedKey = ''
  let aborted = false
  const provider = new OpenAiProvider({
    validationTimeoutMs: 5,
    validationClientFactory: (apiKey) => {
      receivedKey = apiKey
      return {
        listModels(signal) {
          return new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              aborted = true
              reject(Object.assign(new Error('must not escape'), { name: 'AbortError' }))
            })
          })
        }
      }
    }
  })

  await assert.rejects(provider.validateApiKey('test-key'), (error: unknown) => {
    assert.equal((error as { code?: string }).code, 'TIMEOUT')
    assert.doesNotMatch((error as Error).message, /must not escape|test-key/)
    return true
  })
  assert.equal(receivedKey, 'test-key')
  assert.equal(aborted, true)
})

test('onboarding validation saves only an accepted key and selects cloud transcription', async () => {
  const writes: string[] = []
  const storage = new SecureStorageService({
    async setPassword(_service, _account, value) {
      writes.push(value)
    },
    async getPassword() {
      throw new Error('No Keychain read is needed for supplied-key validation')
    },
    async deletePassword() {
      return false
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  let validation: 'accept' | 'invalid' | 'network' = 'invalid'
  const provider = new OpenAiProvider({
    validationClientFactory: () => ({
      async listModels() {
        if (validation === 'invalid') throw { status: 401, message: 'raw invalid response' }
        if (validation === 'network') throw { name: 'APIConnectionError', message: 'raw network' }
      }
    })
  })
  const manager = new AiProviderManager(settings, storage, {
    providers: [['openai', provider]]
  })

  assert.deepEqual(await manager.validateAndSaveOpenAiKey('bad-key'), {
    status: 'error',
    code: 'INVALID_KEY',
    message:
      'That API key was not accepted. Check for a stray space or an extra character copied with the key, then try again.',
    selectField: true,
    retryable: true
  })
  assert.deepEqual(writes, [])

  validation = 'network'
  const network = await manager.validateAndSaveOpenAiKey('kept-for-retry')
  assert.equal(network.status, 'error')
  assert.equal(network.status === 'error' && network.code, 'NO_NETWORK')
  assert.doesNotMatch(network.status === 'error' ? network.message : '', /raw|kept-for-retry/)
  assert.deepEqual(writes, [])

  validation = 'accept'
  assert.deepEqual(await manager.validateAndSaveOpenAiKey('valid-key'), { status: 'success' })
  assert.deepEqual(writes, ['valid-key'])
  assert.equal(
    settings.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL),
    OPENAI_TRANSCRIPTION_MODEL
  )
})

test('accepted key reports a finite keychain failure and never marks metadata configured', async () => {
  const storage = new SecureStorageService({
    async setPassword() {
      throw new Error('keychain account and secret must not escape')
    },
    async getPassword() {
      return null
    },
    async deletePassword() {
      return false
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  const provider = new OpenAiProvider({
    validationClientFactory: () => ({
      async listModels() {
        return undefined
      }
    })
  })
  const manager = new AiProviderManager(settings, storage, {
    providers: [['openai', provider]]
  })

  assert.deepEqual(await manager.validateAndSaveOpenAiKey('valid-key'), {
    status: 'error',
    code: 'KEYCHAIN_SAVE_FAILED',
    message: 'The key was accepted but could not be saved to your keychain.',
    selectField: false,
    retryable: true
  })
  assert.notEqual(settings.getApiKeyStatus('openai'), 'configured')
})

test('Settings credential validation saves metadata without changing transcription or transform selection', async () => {
  const writes: string[] = []
  const storage = new SecureStorageService({
    async setPassword(_service, _account, value) {
      writes.push(value)
    },
    async getPassword() {
      throw new Error('Settings snapshots must not read Keychain')
    },
    async deletePassword() {
      return true
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  settings.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, 'small.en')
  settings.setSetting(SettingsKeys.ACTIVE_AI_PROVIDER, 'openai')
  const provider = new OpenAiProvider({
    validationClientFactory: () => ({ listModels: () => Promise.resolve() })
  })
  const manager = new AiProviderManager(settings, storage, {
    providers: [['openai', provider]]
  })
  const credentials = new SettingsOpenAiCredentialService(manager, settings)

  assert.deepEqual(credentials.getSnapshot(), { status: 'not-configured', hint: null })
  // The display hint is derived from the freshly validated key, never a Keychain read.
  assert.deepEqual(await credentials.validateAndSave('settings-key'), {
    status: 'success',
    snapshot: { status: 'configured', hint: 'sk-…-key' }
  })
  assert.deepEqual(writes, ['settings-key'])
  assert.equal(settings.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL), 'small.en')
  assert.equal(settings.getSetting(SettingsKeys.ACTIVE_AI_PROVIDER), 'openai')
})

test('Settings credential deletion restores a usable transcription selection', async () => {
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      throw new Error('Settings snapshots must not read Keychain')
    },
    async deletePassword() {
      return true
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  settings.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, OPENAI_TRANSCRIPTION_MODEL)
  const manager = new AiProviderManager(settings, storage, {
    providers: []
  })
  let healed = 0
  const credentials = new SettingsOpenAiCredentialService(manager, settings, async () => {
    healed += 1
  })

  assert.deepEqual(await credentials.delete(), {
    status: 'success',
    snapshot: { status: 'not-configured', hint: null }
  })
  assert.equal(healed, 1)
})

test('Settings credential deletion returns a finite error without a Keychain read', async () => {
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      throw new Error('Deletion must not first read Keychain')
    },
    async deletePassword() {
      throw new Error('private keychain failure')
    }
  })
  const settings = new SettingsService(storage, { store: memoryStore() })
  await settings.init()
  const manager = new AiProviderManager(settings, storage, {
    providers: []
  })
  const credentials = new SettingsOpenAiCredentialService(manager, settings)

  assert.deepEqual(await credentials.delete(), {
    status: 'error',
    code: 'KEYCHAIN_DELETE_FAILED',
    message: 'The saved API key could not be removed from your keychain.',
    retryable: true,
    selectField: false,
    snapshot: { status: 'not-configured', hint: null }
  })
})

test('refinement sends each model a reasoning effort it accepts', async () => {
  const requests: OpenAiRefinementRequest[] = []
  const provider = new OpenAiProvider({
    refinementClientFactory: () => ({
      async createChatCompletion(request) {
        requests.push(request)
        return ' Rewritten. '
      }
    })
  })

  for (const model of OPENAI_REFINEMENT_MODELS) {
    assert.equal(
      await provider.applyPrompt('raw dictation', 'Clean it up.', 'sk-test-key', model.id),
      'Rewritten.'
    )
  }

  // GPT-6.1 Sol rejects "none"; sending it would fail every 6.1 Sol refinement.
  assert.deepEqual(
    requests.map((request) => [request.model, request.reasoning_effort, request.verbosity]),
    [
      ['gpt-6-luna', 'none', 'low'],
      ['gpt-6-sol', 'none', 'low'],
      ['gpt-6.1-sol', 'low', 'low']
    ]
  )
})
