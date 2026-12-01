import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { DEFAULT_ONBOARDING_SEMANTIC_STATE } from '../src/common/types/onboarding.ts'
import type {
  ModelInstallJobSnapshot,
  OnboardingLiveProbeSnapshot
} from '../src/common/types/onboarding.ts'
import {
  branchForSnapshot,
  canContinue,
  defaultTryMode,
  entryScreenForSnapshot,
  formatModelFailure,
  formatModelProgress,
  installedModelCount,
  mergeModelJob,
  MODEL_PRESENTATION,
  nextScreen,
  previousScreen,
  resolveOnboardingKeyboardAction
} from '../src/renderer/views/GettingStarted/onboardingWizard.ts'

const jobs = (overrides: Partial<ModelInstallJobSnapshot> = {}): ModelInstallJobSnapshot => ({
  modelId: 'base.en',
  phase: 'not-installed',
  downloadedBytes: 0,
  totalBytes: 150_000_000,
  percentage: 0,
  selected: false,
  retryable: false,
  ...overrides
})

const snapshot = (
  overrides: Partial<OnboardingLiveProbeSnapshot> = {}
): OnboardingLiveProbeSnapshot => ({
  semantic: DEFAULT_ONBOARDING_SEMANTIC_STATE,
  credential: 'missing',
  transcription: {
    choice: 'unset',
    state: 'unselected',
    selectedModelId: null,
    mayAdvance: false,
    usableNow: false
  },
  models: { jobs: [], installedCount: 0, activeModelId: null },
  permissions: { microphone: 'not-determined', accessibility: 'not-granted' },
  hotkeys: { phase: 'idle', bindings: [], startUsable: true },
  entry: {
    disposition: 'open',
    screen: 'intro',
    branch: null,
    defaultTryMode: null,
    blockingIssue: null
  },
  ...overrides
})

describe('live onboarding model updates', () => {
  it('keeps Continue blocked until the newly selected model finishes installing', () => {
    const original = snapshot({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
      models: {
        jobs: [jobs({ phase: 'installed', selected: true })],
        installedCount: 1,
        activeModelId: 'base.en'
      }
    })
    const selected = jobs({ modelId: 'small.en', phase: 'downloading', selected: true })
    const downloading = mergeModelJob(original, selected)
    const canLeaveModelScreen = (current: OnboardingLiveProbeSnapshot): boolean =>
      canContinue({
        screen: 'choose-model',
        branch: 'local',
        snapshot: current,
        apiKeyAccepted: false,
        microphoneLive: false
      })

    assert.equal(canLeaveModelScreen(downloading), false)
    assert.equal(downloading.models.activeModelId, 'small.en')
    assert.deepEqual(
      downloading.models.jobs.filter((job) => job.selected).map((job) => job.modelId),
      ['small.en']
    )

    const installed = mergeModelJob(downloading, { ...selected, phase: 'installed' })
    assert.equal(canLeaveModelScreen(installed), true)
    assert.equal(installed.transcription.usableNow, true)
    assert.equal(installed.transcription.selectedModelId, 'small.en')
    assert.equal(installed.models.installedCount, 2)
    assert.equal(original.models.activeModelId, 'base.en')
    assert.equal(original.models.jobs[0].selected, true)
  })

  it('does not switch the OpenAI setup path when a background model download completes', () => {
    const original = snapshot({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'openai' },
      transcription: {
        choice: 'openai',
        state: 'openai-key-ready',
        selectedModelId: null,
        mayAdvance: true,
        usableNow: true
      }
    })
    const updated = mergeModelJob(original, jobs({ phase: 'installed', selected: false }))

    assert.deepEqual(updated.transcription, original.transcription)
    assert.equal(updated.models.activeModelId, null)
    assert.equal(updated.models.installedCount, 1)
    assert.equal(
      canContinue({
        screen: 'connect-openai',
        branch: 'openai',
        snapshot: updated,
        apiKeyAccepted: true,
        microphoneLive: false
      }),
      true
    )
  })
})

describe('six-screen onboarding flow', () => {
  it('routes both screen-three variants without adding progress or summary screens', () => {
    assert.equal(nextScreen('intro', 'openai'), 'speech-to-text')
    assert.equal(nextScreen('speech-to-text', 'openai'), 'connect-openai')
    assert.equal(nextScreen('speech-to-text', 'local'), 'choose-model')
    assert.equal(nextScreen('connect-openai', 'openai'), 'microphone')
    assert.equal(nextScreen('choose-model', 'local'), 'microphone')
    assert.equal(nextScreen('microphone', 'openai'), 'text-insertion')
    assert.equal(nextScreen('text-insertion', 'openai'), 'try')
    assert.equal(nextScreen('try', 'openai'), 'try')
  })

  it('uses Back as the complete correction path for either provider', () => {
    assert.equal(previousScreen('speech-to-text', 'openai'), 'intro')
    assert.equal(previousScreen('connect-openai', 'openai'), 'speech-to-text')
    assert.equal(previousScreen('choose-model', 'local'), 'speech-to-text')
    assert.equal(previousScreen('microphone', 'openai'), 'connect-openai')
    assert.equal(previousScreen('microphone', 'local'), 'choose-model')
    assert.equal(previousScreen('try', 'local'), 'text-insertion')
  })

  it('derives resume screen and branch from the live snapshot', () => {
    const resumed = snapshot({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
      entry: {
        disposition: 'open',
        screen: 'microphone',
        branch: 'local',
        defaultTryMode: null,
        blockingIssue: null
      }
    })
    assert.equal(entryScreenForSnapshot(resumed), 'microphone')
    assert.equal(branchForSnapshot(resumed), 'local')
  })

  it('derives the Try mode from live accessibility permission', () => {
    const notGranted = snapshot()
    const granted = snapshot({
      permissions: { microphone: 'granted', accessibility: 'ready' }
    })
    assert.equal(defaultTryMode(notGranted), 'review')
    assert.equal(defaultTryMode(granted), 'insert')
    assert.equal(notGranted.semantic, DEFAULT_ONBOARDING_SEMANTIC_STATE)
  })
})

describe('onboarding action gates', () => {
  it('does not advance cloud until validation succeeds', () => {
    const missing = snapshot({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'openai' },
      transcription: {
        choice: 'openai',
        state: 'openai-key-missing',
        selectedModelId: null,
        mayAdvance: false,
        usableNow: false
      }
    })
    assert.equal(
      canContinue({
        screen: 'connect-openai',
        branch: 'openai',
        snapshot: missing,
        apiKeyAccepted: false,
        microphoneLive: false
      }),
      false
    )
    assert.equal(
      canContinue({
        screen: 'connect-openai',
        branch: 'openai',
        snapshot: missing,
        apiKeyAccepted: true,
        microphoneLive: false
      }),
      true
    )
  })

  it('keeps local Continue disabled until the selected model has installed', () => {
    const installing = snapshot({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
      transcription: {
        choice: 'local',
        state: 'local-model-installing',
        selectedModelId: 'base.en',
        mayAdvance: false,
        usableNow: false
      },
      models: {
        jobs: [jobs({ phase: 'downloading', selected: true, percentage: 8, retryable: true })],
        installedCount: 0,
        activeModelId: null
      }
    })
    assert.equal(
      canContinue({
        screen: 'choose-model',
        branch: 'local',
        snapshot: installing,
        apiKeyAccepted: false,
        microphoneLive: false
      }),
      false
    )

    const installed = snapshot({
      semantic: { ...DEFAULT_ONBOARDING_SEMANTIC_STATE, providerChoice: 'local' },
      transcription: {
        choice: 'local',
        state: 'local-model-ready',
        selectedModelId: 'base.en',
        mayAdvance: true,
        usableNow: true
      },
      models: {
        jobs: [jobs({ phase: 'installed', selected: true, percentage: 100 })],
        installedCount: 1,
        activeModelId: 'base.en'
      }
    })
    assert.equal(
      canContinue({
        screen: 'choose-model',
        branch: 'local',
        snapshot: installed,
        apiKeyAccepted: false,
        microphoneLive: false
      }),
      true
    )
  })

  it('accepts a live or previously granted microphone and requires Accessibility readiness', () => {
    const permissions = snapshot({
      permissions: { microphone: 'granted', accessibility: 'not-granted' }
    })
    assert.equal(
      canContinue({
        screen: 'microphone',
        branch: 'openai',
        snapshot: permissions,
        apiKeyAccepted: true,
        microphoneLive: false
      }),
      true
    )
    assert.equal(
      canContinue({
        screen: 'microphone',
        branch: 'openai',
        snapshot: permissions,
        apiKeyAccepted: true,
        microphoneLive: true
      }),
      true
    )
    assert.equal(
      canContinue({
        screen: 'text-insertion',
        branch: 'openai',
        snapshot: permissions,
        apiKeyAccepted: true,
        microphoneLive: true
      }),
      false
    )
    assert.equal(
      canContinue({
        screen: 'microphone',
        branch: 'openai',
        snapshot: snapshot(),
        apiKeyAccepted: true,
        microphoneLive: false
      }),
      false
    )
  })
})

describe('model and shortcut presentation', () => {
  it('uses only the three approved English Whisper choices and supports concurrent installs', () => {
    assert.deepEqual(
      MODEL_PRESENTATION.map(({ id, name, size }) => ({ id, name, size })),
      [
        { id: 'base.en', name: 'Base', size: '150 MB' },
        { id: 'small.en', name: 'Small', size: '500 MB' },
        { id: 'medium.en', name: 'Medium', size: '1.5 GB' }
      ]
    )
    assert.equal(
      installedModelCount([
        jobs({ modelId: 'base.en', phase: 'installed' }),
        jobs({ modelId: 'small.en', phase: 'downloading' }),
        jobs({ modelId: 'medium.en', phase: 'installed' })
      ]),
      2
    )
    assert.equal(formatModelProgress(jobs({ phase: 'downloading', percentage: 42.4 })), '42%')
    assert.equal(formatModelProgress(jobs({ phase: 'verifying' })), 'Verifying…')
  })

  it('explains every install failure reason, matching the Settings vocabulary', () => {
    assert.equal(formatModelFailure('NO_NETWORK'), 'Could not install: no network')
    assert.equal(formatModelFailure('TIMEOUT'), 'Could not install: timeout')
    assert.equal(formatModelFailure('INSUFFICIENT_SPACE'), 'Could not install: insufficient space')
    assert.equal(
      formatModelFailure('SYSTEM_INCOMPATIBLE'),
      'Could not install: system incompatible'
    )
    assert.equal(formatModelFailure('CHECKSUM_MISMATCH'), 'Could not install: checksum mismatch')
    assert.equal(formatModelFailure('INSTALL_FAILED'), 'Could not install: install failed')
    assert.equal(formatModelFailure('INTERRUPTED'), 'Could not install: interrupted')
    assert.equal(formatModelFailure(undefined), 'Could not install')
  })
})

describe('window keyboard policy', () => {
  it('routes Enter to the enabled primary regardless of the focused control', () => {
    for (const screen of [
      'intro',
      'speech-to-text',
      'connect-openai',
      'choose-model',
      'microphone',
      'text-insertion',
      'try'
    ] as const) {
      assert.equal(
        resolveOnboardingKeyboardAction({
          key: 'Enter',
          screen,
          tryPhase: 'armed',
          capturingHotkey: false
        }),
        'primary'
      )
    }
  })

  it('cancels a live Try take in place and blocks navigation while it finalizes', () => {
    assert.equal(
      resolveOnboardingKeyboardAction({
        key: 'Escape',
        screen: 'try',
        tryPhase: 'listening',
        capturingHotkey: false
      }),
      'cancel-try'
    )
    for (const tryPhase of ['transcribing', 'finalizing', 'typing'] as const) {
      assert.equal(
        resolveOnboardingKeyboardAction({
          key: 'Escape',
          screen: 'try',
          tryPhase,
          capturingHotkey: false
        }),
        'none'
      )
    }
    assert.equal(
      resolveOnboardingKeyboardAction({
        key: 'Escape',
        screen: 'try',
        tryPhase: 'armed',
        capturingHotkey: false
      }),
      'back'
    )
  })

  it('leaves captured shortcut keys to the rebind control', () => {
    assert.equal(
      resolveOnboardingKeyboardAction({
        key: 'Escape',
        screen: 'intro',
        tryPhase: 'armed',
        capturingHotkey: true
      }),
      'none'
    )
  })
})
