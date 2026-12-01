import assert from 'node:assert/strict'
import test from 'node:test'

import { PRODUCT_NAME, TRANSFORMS_LABEL } from '../src/common/product.ts'
import {
  DEFAULT_ONBOARDING_SEMANTIC_STATE,
  isOnboardingSemanticState,
  isOnboardingWhisperModelId,
  resolveOnboardingEntry,
  type OnboardingResolverInput
} from '../src/common/types/onboarding.ts'
import { canContinue } from '../src/renderer/views/GettingStarted/onboardingWizard.ts'

const baseline: OnboardingResolverInput = {
  semantic: DEFAULT_ONBOARDING_SEMANTIC_STATE,
  transcription: {
    choice: 'unset',
    state: 'unselected',
    selectedModelId: null,
    mayAdvance: false,
    usableNow: false
  },
  permissions: { microphone: 'not-determined', accessibility: 'not-granted' },
  hotkeys: { phase: 'idle', bindings: [], startUsable: true }
}

test('the user-facing identity and semantic state have one stable contract', () => {
  assert.equal(PRODUCT_NAME, 'Saywave')
  assert.equal(TRANSFORMS_LABEL, 'Transforms')
  assert.deepEqual(Object.keys(DEFAULT_ONBOARDING_SEMANTIC_STATE).sort(), [
    'completed',
    'firstSuccessfulDictation',
    'menuBarHintShown',
    'providerChoice',
    'reviewInsertOfferShown',
    'schemaVersion'
  ])
  assert.equal(isOnboardingSemanticState(DEFAULT_ONBOARDING_SEMANTIC_STATE), true)
  assert.equal(
    isOnboardingSemanticState({ ...DEFAULT_ONBOARDING_SEMANTIC_STATE, screen: 'microphone' }),
    false
  )
  assert.equal(
    isOnboardingSemanticState({ ...DEFAULT_ONBOARDING_SEMANTIC_STATE, completed: 'yes' }),
    false
  )
})

test('only the three onboarding Whisper models cross the contract boundary', () => {
  for (const modelId of ['base.en', 'small.en', 'medium.en']) {
    assert.equal(isOnboardingWhisperModelId(modelId), true)
  }
  for (const modelId of ['tiny.en', 'large-v3', 'unsupported-model']) {
    assert.equal(isOnboardingWhisperModelId(modelId), false)
  }
})

test('launch and resume derive the first actionable screen from semantic intent and live probes', () => {
  assert.deepEqual(resolveOnboardingEntry(baseline), {
    disposition: 'open',
    screen: 'intro',
    branch: null,
    defaultTryMode: null,
    blockingIssue: null
  })

  assert.equal(
    resolveOnboardingEntry({
      ...baseline,
      semantic: { ...baseline.semantic, providerChoice: 'openai' },
      transcription: { ...baseline.transcription, choice: 'openai', state: 'openai-key-missing' }
    }).disposition === 'open' &&
      resolveOnboardingEntry({
        ...baseline,
        semantic: { ...baseline.semantic, providerChoice: 'openai' },
        transcription: { ...baseline.transcription, choice: 'openai', state: 'openai-key-missing' }
      }).screen,
    'connect-openai'
  )

  const localInstalling: OnboardingResolverInput = {
    ...baseline,
    semantic: { ...baseline.semantic, providerChoice: 'local' },
    transcription: {
      choice: 'local',
      state: 'local-model-installing',
      selectedModelId: 'base.en',
      mayAdvance: true,
      usableNow: false
    }
  }
  assert.equal(
    resolveOnboardingEntry(localInstalling).disposition === 'open' &&
      resolveOnboardingEntry(localInstalling).screen,
    'microphone'
  )

  const microphoneReady: OnboardingResolverInput = {
    ...localInstalling,
    permissions: { microphone: 'granted', accessibility: 'not-granted' }
  }
  assert.equal(
    resolveOnboardingEntry(microphoneReady).disposition === 'open' &&
      resolveOnboardingEntry(microphoneReady).screen,
    'text-insertion'
  )

  const insertReady: OnboardingResolverInput = {
    ...microphoneReady,
    permissions: { microphone: 'granted', accessibility: 'ready' }
  }
  assert.deepEqual(resolveOnboardingEntry(insertReady), {
    disposition: 'open',
    screen: 'try',
    branch: 'local',
    defaultTryMode: 'insert',
    blockingIssue: null
  })
})

test('completion closes onboarding and a Start conflict remains screen-orthogonal', () => {
  assert.deepEqual(
    resolveOnboardingEntry({
      ...baseline,
      semantic: { ...baseline.semantic, completed: true }
    }),
    { disposition: 'closed', reason: 'completed' }
  )

  assert.deepEqual(
    resolveOnboardingEntry({
      ...baseline,
      hotkeys: { phase: 'idle', bindings: [], startUsable: false }
    }),
    {
      disposition: 'open',
      screen: 'intro',
      branch: null,
      defaultTryMode: null,
      blockingIssue: 'start-hotkey-conflict'
    }
  )
})

test('recording-scoped shortcuts do not masquerade as an idle Start conflict', () => {
  const resolution = resolveOnboardingEntry({
    ...baseline,
    semantic: {
      ...baseline.semantic,
      providerChoice: 'local'
    },
    transcription: {
      ...baseline.transcription,
      choice: 'local',
      state: 'local-model-ready',
      mayAdvance: true,
      usableNow: true,
      selectedModelId: 'base.en'
    },
    permissions: {
      microphone: 'granted',
      accessibility: 'ready'
    },
    hotkeys: {
      ...baseline.hotkeys,
      phase: 'session-live',
      startUsable: false
    }
  })

  assert.equal(resolution.disposition === 'open' && resolution.blockingIssue, null)
})

test('a granted microphone keeps Continue available after Back or a probe-derived resume', () => {
  const microphoneReady: OnboardingResolverInput = {
    ...baseline,
    permissions: { microphone: 'granted', accessibility: 'not-granted' }
  }

  assert.equal(
    canContinue({
      screen: 'microphone',
      branch: 'openai',
      snapshot: microphoneReady,
      apiKeyAccepted: true,
      microphoneLive: false
    }),
    true
  )
})
