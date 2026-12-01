import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { TranscriptionService } from '../src/main/features/transcription/TranscriptionService.ts'
import type { SettingsService } from '../src/main/features/settings/SettingsService.ts'
import type { AiProviderManager } from '../src/main/features/settings/AiProviderManager.ts'
import { TranscriptionProviderManager } from '../src/main/features/transcription/TranscriptionProviderManager.ts'
import type { ITranscriptionProvider } from '../src/main/features/transcription/providers/ITranscriptionProvider.ts'
import {
  OpenAiTranscriptionCancelled,
  OpenAiTranscriptionProvider
} from '../src/main/features/transcription/providers/OpenAiTranscriptionProvider.ts'
import { SettingsKeys } from '../src/common/ipcEvents.ts'
import {
  API_KEY_NAMES,
  DEFAULT_OPENAI_REFINEMENT_MODEL,
  OPENAI_TRANSCRIPTION_MODEL
} from '../src/common/constants.ts'
import { SecureStorageService } from '../src/main/services/SecureStorageService.ts'

const createService = (
  activePromptId: string | null,
  improvement: () => Promise<string>
): TranscriptionService => {
  const provider: ITranscriptionProvider = {
    type: 'local',
    name: 'local',
    async transcribe() {
      return 'raw transcript'
    },
    async getAvailableModels() {
      return [
        { id: 'base.en', name: 'base', provider: 'local', description: 'base', available: true }
      ]
    },
    async isConfigured() {
      return true
    },
    requiresCleaning() {
      return false
    },
    requiresAiImprovement() {
      return true
    }
  }
  const settings = {
    getSetting(key: string) {
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) return 'base.en'
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID) return activePromptId
      return null
    },
    getPrompts() {
      return [{ id: 'refine', name: 'Refine', text: 'Improve it', applyAutomatically: false }]
    }
  } as SettingsService
  const ai = { applyInteractivePrompt: improvement } as AiProviderManager
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [['local', provider]]
  })
  return new TranscriptionService(settings, ai, undefined, manager)
}

test('no refinement preserves the raw transcript', async () => {
  const service = createService(null, async () => 'should not run')
  assert.equal(await service.transcribeAndRewrite('audio.wav'), 'raw transcript')
})

test('failed or empty refinement preserves the raw transcript', async () => {
  const failing = createService('refine', async () => Promise.reject(new Error('unavailable')))
  const empty = createService('refine', async () => '')
  assert.equal(await failing.transcribeAndRewrite('audio.wav'), 'raw transcript')
  assert.equal(await empty.transcribeAndRewrite('audio.wav'), 'raw transcript')
})

test('a persisted cloud transcription selection is dispatched to the OpenAI provider', async () => {
  const cloud: ITranscriptionProvider = {
    type: 'openai',
    name: 'openai',
    async transcribe(_audioPath, modelId) {
      return `cloud-${modelId}`
    },
    async getAvailableModels() {
      return [
        {
          id: OPENAI_TRANSCRIPTION_MODEL,
          name: 'GPT Transcribe',
          provider: 'openai',
          description: 'cloud',
          available: true
        }
      ]
    },
    async isConfigured() {
      return true
    },
    requiresCleaning() {
      return false
    },
    requiresAiImprovement() {
      return false
    }
  }
  const settings = {
    getSetting(key: string) {
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) return OPENAI_TRANSCRIPTION_MODEL
      return null
    }
  } as SettingsService
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [['openai', cloud]]
  })
  const service = new TranscriptionService(settings, {} as AiProviderManager, undefined, manager)

  assert.equal(await service.transcribe('audio.wav'), `cloud-${OPENAI_TRANSCRIPTION_MODEL}`)
})

test('local recording readiness does not inspect cloud-provider credentials', async () => {
  let cloudAvailabilityReads = 0
  const local: ITranscriptionProvider = {
    type: 'local',
    name: 'local',
    async transcribe() {
      return 'local'
    },
    async getAvailableModels() {
      return [
        { id: 'base.en', name: 'base', provider: 'local', description: 'base', available: true }
      ]
    },
    async isConfigured() {
      return true
    },
    requiresCleaning: () => false,
    requiresAiImprovement: () => false
  }
  const cloud: ITranscriptionProvider = {
    ...local,
    type: 'openai',
    name: 'openai',
    async getAvailableModels() {
      cloudAvailabilityReads += 1
      throw new Error('cloud credential lookup must not run')
    }
  }
  const settings = {
    getSetting: (key: string) =>
      key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL ? 'base.en' : null
  } as SettingsService
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [
      ['local', local],
      ['openai', cloud]
    ]
  })
  const service = new TranscriptionService(settings, {} as AiProviderManager, undefined, manager)

  assert.equal(await service.hasAvailableSelectedModel(), true)
  assert.equal(cloudAvailabilityReads, 0)
})

test('cloud recording readiness uses non-secret credential metadata before microphone capture', async () => {
  let providerDiscoveryReads = 0
  let keyStatus: 'configured' | 'not-configured' | 'unknown' = 'unknown'
  const settings = {
    getSetting: (key: string) =>
      key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL ? OPENAI_TRANSCRIPTION_MODEL : null,
    getApiKeyStatus: () => keyStatus
  } as SettingsService
  const cloud: ITranscriptionProvider = {
    type: 'openai',
    name: 'openai',
    async transcribe() {
      return 'cloud'
    },
    async getAvailableModels() {
      providerDiscoveryReads += 1
      return [
        {
          id: OPENAI_TRANSCRIPTION_MODEL,
          name: 'OpenAI',
          provider: 'openai',
          description: 'cloud',
          available: true
        }
      ]
    },
    requiresCleaning: () => false,
    requiresAiImprovement: () => false
  }
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [['openai', cloud]]
  })
  const service = new TranscriptionService(settings, {} as AiProviderManager, undefined, manager)

  assert.equal(await service.hasAvailableSelectedModel(), false)
  keyStatus = 'not-configured'
  assert.equal(await service.hasAvailableSelectedModel(), false)
  keyStatus = 'configured'
  assert.equal(await service.hasAvailableSelectedModel(), true)
  assert.equal(providerDiscoveryReads, 0)
})

test('one dictation leases the OpenAI credential across cloud transcription and refinement', async () => {
  let keychainReads = 0
  let logicalCredentialReads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword(service, account) {
      assert.equal(service, 'saywave')
      assert.equal(account, API_KEY_NAMES.openai)
      keychainReads += 1
      return 'fixture-key'
    },
    async deletePassword() {
      return false
    }
  })
  const settings = {
    getSetting(key: string) {
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) return OPENAI_TRANSCRIPTION_MODEL
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID) return 'refine'
      return null
    },
    getPrompts() {
      return [
        {
          id: 'refine',
          name: 'Refine',
          text: 'Improve it',
          applyAutomatically: false,
          model: 'gpt-6-sol'
        }
      ]
    },
    async getApiKey(key: string) {
      logicalCredentialReads += 1
      return storage.getSecret(key)
    }
  } as SettingsService
  const cloud: ITranscriptionProvider = {
    type: 'openai',
    name: 'openai',
    async transcribe() {
      await settings.getApiKey(API_KEY_NAMES.openai)
      return 'raw transcript'
    },
    async getAvailableModels() {
      return [
        {
          id: OPENAI_TRANSCRIPTION_MODEL,
          name: 'GPT Transcribe',
          provider: 'openai',
          description: 'cloud',
          available: true
        }
      ]
    },
    requiresCleaning: () => false,
    requiresAiImprovement: () => true
  }
  const refinementModels: (string | undefined)[] = []
  const ai = {
    async applyInteractivePrompt(_text: string, _instructions: string, modelName?: string) {
      refinementModels.push(modelName)
      await settings.getApiKey(API_KEY_NAMES.openai)
      return 'refined transcript'
    }
  } as unknown as AiProviderManager
  const manager = new TranscriptionProviderManager(settings, storage, {
    providers: [['openai', cloud]]
  })
  const service = new TranscriptionService(settings, ai, storage, manager)

  assert.equal(await service.transcribeAndRewrite('audio.wav'), 'refined transcript')
  // Refinement must run with the selected prompt's own model, not a global selection.
  assert.deepEqual(refinementModels, ['gpt-6-sol'])
  assert.equal(logicalCredentialReads, 2)
  assert.equal(keychainReads, 1)
})

test('separate local dictations do not retain a refinement credential between workflows', async () => {
  let keychainReads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      keychainReads += 1
      return 'fixture-key'
    },
    async deletePassword() {
      return false
    }
  })
  const settings = {
    getSetting(key: string) {
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) return 'base.en'
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID) return 'refine'
      return null
    },
    getPrompts() {
      return [{ id: 'refine', name: 'Refine', text: 'Improve it', applyAutomatically: false }]
    },
    getApiKey: (key: string) => storage.getSecret(key)
  } as SettingsService
  const local: ITranscriptionProvider = {
    type: 'local',
    name: 'local',
    async transcribe() {
      return 'raw transcript'
    },
    async getAvailableModels() {
      return [
        { id: 'base.en', name: 'Base', provider: 'local', description: 'local', available: true }
      ]
    },
    requiresCleaning: () => false,
    requiresAiImprovement: () => true
  }
  const refinementModels: (string | undefined)[] = []
  const ai = {
    async applyInteractivePrompt(_text: string, _instructions: string, modelName?: string) {
      refinementModels.push(modelName)
      await settings.getApiKey(API_KEY_NAMES.openai)
      return 'refined transcript'
    }
  } as unknown as AiProviderManager
  const manager = new TranscriptionProviderManager(settings, storage, {
    providers: [['local', local]]
  })
  const service = new TranscriptionService(settings, ai, storage, manager)

  assert.equal(await service.transcribeAndRewrite('first.wav'), 'refined transcript')
  assert.equal(keychainReads, 1)
  assert.equal(await service.transcribeAndRewrite('second.wav'), 'refined transcript')
  assert.equal(keychainReads, 2)
  // A legacy prompt stored without a model runs with the default refinement model.
  assert.deepEqual(refinementModels, [
    DEFAULT_OPENAI_REFINEMENT_MODEL,
    DEFAULT_OPENAI_REFINEMENT_MODEL
  ])
})

test('cancelling while the OpenAI key is being read stops the audio upload', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'saywave-cancel-'))
  const audio = path.join(dir, 'take.wav')
  await fs.promises.writeFile(audio, Buffer.alloc(32))
  try {
    const controller = new AbortController()
    const uploads: Array<AbortSignal | undefined> = []
    const provider = new OpenAiTranscriptionProvider(
      {
        async getApiKey() {
          controller.abort() // The person cancels while macOS is still asking for Keychain access.
          return 'sk-test-key'
        }
      },
      {
        async request(_key, _path, _model, signal) {
          uploads.push(signal)
          return 'uploaded'
        }
      }
    )
    await assert.rejects(
      provider.transcribe(audio, undefined, { signal: controller.signal }),
      OpenAiTranscriptionCancelled
    )
    assert.equal(uploads.length, 0)

    const live = new AbortController()
    const forwarding = new OpenAiTranscriptionProvider(
      { getApiKey: async () => 'sk-test-key' },
      {
        async request(_key, _path, _model, signal) {
          uploads.push(signal)
          return 'uploaded'
        }
      }
    )
    assert.equal(await forwarding.transcribe(audio, undefined, { signal: live.signal }), 'uploaded')
    assert.equal(uploads.at(-1), live.signal)
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
})

test('a dictation cancelled during transcription never sends its text to refinement', async () => {
  const controller = new AbortController()
  let refinements = 0
  const provider: ITranscriptionProvider = {
    type: 'openai',
    name: 'openai',
    async transcribe() {
      controller.abort() // The person cancels while the transcript is on its way back.
      return 'raw transcript'
    },
    async getAvailableModels() {
      return [
        {
          id: OPENAI_TRANSCRIPTION_MODEL,
          name: 'GPT Transcribe',
          provider: 'openai',
          description: 'cloud',
          available: true
        }
      ]
    },
    async isConfigured() {
      return true
    },
    requiresCleaning() {
      return false
    },
    requiresAiImprovement() {
      return true
    }
  }
  const settings = {
    getSetting(key: string) {
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL) return OPENAI_TRANSCRIPTION_MODEL
      if (key === SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID) return 'refine'
      return null
    },
    getPrompts() {
      return [{ id: 'refine', name: 'Refine', text: 'Improve it', applyAutomatically: false }]
    }
  } as SettingsService
  const ai = {
    async applyInteractivePrompt() {
      refinements += 1
      return 'refined'
    }
  } as unknown as AiProviderManager
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [['openai', provider]]
  })
  const service = new TranscriptionService(settings, ai, undefined, manager)

  assert.equal(
    await service.transcribeAndRewrite('audio.wav', undefined, { signal: controller.signal }),
    'raw transcript'
  )
  assert.equal(refinements, 0)
})
