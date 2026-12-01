import assert from 'node:assert/strict'
import test from 'node:test'

import { TranscriptionProviderManager } from '../src/main/features/transcription/TranscriptionProviderManager.ts'
import type { SettingsService } from '../src/main/features/settings/SettingsService.ts'
import type {
  ITranscriptionProvider,
  TranscriptionModel
} from '../src/main/features/transcription/providers/ITranscriptionProvider.ts'
import { OPENAI_TRANSCRIPTION_MODEL } from '../src/common/constants.ts'

const settings = {} as SettingsService

const provider = (
  type: 'local' | 'openai',
  models: TranscriptionModel[],
  transcribe: (modelId?: string) => Promise<string> = async (modelId) => `from-${modelId}`
): ITranscriptionProvider => ({
  type,
  name: type,
  async transcribe(_audioPath, modelId) {
    return transcribe(modelId)
  },
  async getAvailableModels() {
    return models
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
})

const model = (
  id: string,
  providerType: 'local' | 'openai',
  available = true
): TranscriptionModel => ({
  id,
  name: id,
  provider: providerType,
  description: id,
  available
})

test('provider routing keeps every explicit model selection exact', async () => {
  const local = provider('local', [model('small.en', 'local'), model('base.en', 'local', false)])
  const cloud = provider('openai', [model(OPENAI_TRANSCRIPTION_MODEL, 'openai')])
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [
      ['local', local],
      ['openai', cloud]
    ]
  })
  const cases = [['small.en', local, 'small.en']] as const
  for (const [requested, expectedProvider, expectedModel] of cases) {
    const resolved = await manager.getProviderForModel(requested)
    assert.equal(resolved.provider, expectedProvider)
    assert.equal(resolved.actualModelId, expectedModel)
  }
  assert.deepEqual(await manager.getProviderForModel(OPENAI_TRANSCRIPTION_MODEL), {
    provider: cloud,
    actualModelId: OPENAI_TRANSCRIPTION_MODEL
  })
  assert.deepEqual(await manager.getProviderForModel('removed-model'), {
    provider: null,
    actualModelId: 'removed-model'
  })
})

test('an absent known local selection recovers only to an installed local model', async () => {
  const local = provider('local', [model('small.en', 'local'), model('base.en', 'local', false)])
  const cloud = provider('openai', [model(OPENAI_TRANSCRIPTION_MODEL, 'openai')])
  const manager = new TranscriptionProviderManager(settings, undefined, {
    providers: [
      ['local', local],
      ['openai', cloud]
    ]
  })

  assert.deepEqual(await manager.getProviderForModel('base.en'), {
    provider: local,
    actualModelId: 'small.en'
  })
  assert.deepEqual(await manager.getProviderForModel('removed-model'), {
    provider: null,
    actualModelId: 'removed-model'
  })
})

test('cloud failure and unavailable cloud selection never silently retry a local model', async () => {
  const local = provider('local', [model('small.en', 'local')])
  const failingCloud = provider('openai', [model(OPENAI_TRANSCRIPTION_MODEL, 'openai')], async () =>
    Promise.reject(new Error('cloud unavailable'))
  )
  const withLocalProvider = new TranscriptionProviderManager(settings, undefined, {
    providers: [
      ['local', local],
      ['openai', failingCloud]
    ]
  })
  await assert.rejects(
    withLocalProvider.transcribe(OPENAI_TRANSCRIPTION_MODEL, 'audio.wav'),
    /cloud unavailable/
  )

  const withoutFallback = new TranscriptionProviderManager(settings, undefined, {
    providers: [['openai', failingCloud]]
  })
  await assert.rejects(
    withoutFallback.transcribe(OPENAI_TRANSCRIPTION_MODEL, 'audio.wav'),
    /cloud unavailable/
  )

  const unavailableCloud = provider('openai', [model(OPENAI_TRANSCRIPTION_MODEL, 'openai', false)])
  const unavailableSelection = new TranscriptionProviderManager(settings, undefined, {
    providers: [
      ['local', local],
      ['openai', unavailableCloud]
    ]
  })
  assert.deepEqual(await unavailableSelection.getProviderForModel(OPENAI_TRANSCRIPTION_MODEL), {
    provider: null,
    actualModelId: OPENAI_TRANSCRIPTION_MODEL
  })
})

test('no providers leaves invalid persisted or unavailable models unroutable', async () => {
  const manager = new TranscriptionProviderManager(settings, undefined, { providers: [] })
  for (const modelId of ['base.en', OPENAI_TRANSCRIPTION_MODEL, 'removed-model']) {
    assert.deepEqual(await manager.getProviderForModel(modelId), {
      provider: null,
      actualModelId: modelId
    })
  }
})
