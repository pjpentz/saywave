import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type {
  ModelInstallJobSnapshot,
  OnboardingLiveProbeSnapshot,
  OnboardingTryEvent
} from '../src/common/types/onboarding.ts'
import {
  captureProductionRecordingStart,
  OnboardingTryCoordinator,
  type ProductionRecordingStartResult
} from '../src/main/features/transcription/OnboardingTryCoordinator.ts'

const modelJob = (patch: Partial<ModelInstallJobSnapshot> = {}): ModelInstallJobSnapshot => ({
  modelId: 'base.en',
  phase: 'downloading',
  downloadedBytes: 20,
  totalBytes: 100,
  percentage: 20,
  selected: true,
  retryable: false,
  ...patch
})

const liveSnapshot = (
  patch: { usableNow?: boolean; startUsable?: boolean } = {}
): OnboardingLiveProbeSnapshot => ({
  semantic: {
    schemaVersion: 1,
    providerChoice: 'local',
    completed: false,
    firstSuccessfulDictation: false,
    menuBarHintShown: false,
    reviewInsertOfferShown: false
  },
  credential: 'unchecked',
  transcription: {
    choice: 'local',
    state: patch.usableNow === false ? 'local-model-installing' : 'local-model-ready',
    selectedModelId: 'base.en',
    mayAdvance: true,
    usableNow: patch.usableNow ?? true
  },
  models: {
    jobs: [],
    installedCount: patch.usableNow === false ? 0 : 1,
    activeModelId: 'base.en'
  },
  permissions: { microphone: 'granted', accessibility: 'ready' },
  hotkeys: {
    phase: 'idle',
    bindings: [],
    startUsable: patch.startUsable ?? true
  },
  entry: {
    disposition: 'open',
    screen: 'try',
    branch: 'local',
    defaultTryMode: 'insert',
    blockingIssue: null
  }
})

interface TryHarness {
  coordinator: OnboardingTryCoordinator
  published: OnboardingTryEvent[]
  cancelled: string[]
  readonly starts: number
  setSnapshot(snapshot: OnboardingLiveProbeSnapshot): void
  setJob(job: ModelInstallJobSnapshot | null): void
  setEligible(eligible: boolean): void
  setStart(start: () => Promise<ProductionRecordingStartResult>): void
  setCancel(cancel: (sessionId: string) => void | Promise<void>): void
}

const createHarness = (): TryHarness => {
  let snapshot = liveSnapshot()
  let selectedJob: ModelInstallJobSnapshot | null = null
  let eligible = true
  let starts = 0
  let cancel = (sessionId: string): void => {
    cancelled.push(sessionId)
  }
  let start = async (): Promise<ProductionRecordingStartResult> => ({
    accepted: true,
    sessionId: 'session-1'
  })
  const published: OnboardingTryEvent[] = []
  const cancelled: string[] = []
  const coordinator = new OnboardingTryCoordinator({
    readiness: {
      getSnapshot: async () => snapshot,
      getSelectedModelJob: async () => selectedJob
    },
    window: { isFocusedAndEligible: () => eligible },
    session: {
      startProductionRecording: async () => {
        starts += 1
        return await start()
      },
      cancelProductionSession: (sessionId) => {
        return cancel(sessionId)
      }
    },
    publisher: { publish: (event) => published.push(event) }
  })
  return {
    coordinator,
    published,
    cancelled,
    get starts() {
      return starts
    },
    setSnapshot(value) {
      snapshot = value
    },
    setJob(value) {
      selectedJob = value
    },
    setEligible(value) {
      eligible = value
    },
    setStart(value) {
      start = value
    },
    setCancel(value) {
      cancel = value
    }
  }
}

it('captures the production Try session before awaiting start readiness', async () => {
  let currentSessionId: string | null = null
  let resolveStart!: (accepted: boolean) => void
  const startReady = new Promise<boolean>((resolve) => {
    resolveStart = resolve
  })

  const result = captureProductionRecordingStart(
    () => {
      currentSessionId = 'owned-session'
      return startReady
    },
    () => currentSessionId
  )

  currentSessionId = 'newer-session'
  resolveStart(true)

  assert.deepEqual(await result, { accepted: false })
})

describe('OnboardingTryCoordinator', () => {
  it('arms only with a usable backend and Start hotkey', async () => {
    const subject = createHarness()
    assert.deepEqual(await subject.coordinator.arm('insert'), {
      status: 'armed',
      mode: 'insert'
    })
    assert.equal(subject.coordinator.mode, 'insert')

    const hotkeyBlocked = createHarness()
    hotkeyBlocked.setSnapshot(liveSnapshot({ startUsable: false }))
    const hotkeyResult = await hotkeyBlocked.coordinator.arm('review')
    assert.equal(hotkeyResult.status, 'error')
    assert.equal(hotkeyResult.code, 'HOTKEY_UNAVAILABLE')
    assert.equal(hotkeyBlocked.starts, 0)

    const backendBlocked = createHarness()
    backendBlocked.setSnapshot(liveSnapshot({ usableNow: false }))
    const backendResult = await backendBlocked.coordinator.arm('review')
    assert.equal(backendResult.status, 'error')
    assert.equal(backendResult.code, 'BACKEND_NOT_READY')
    assert.equal(backendBlocked.coordinator.mode, null)
  })

  it('waits on the selected live model job and arms when its live probe becomes usable', async () => {
    const subject = createHarness()
    const downloading = modelJob()
    subject.setSnapshot(liveSnapshot({ usableNow: false }))
    subject.setJob(downloading)

    assert.deepEqual(await subject.coordinator.arm('review'), {
      status: 'waiting-for-model',
      mode: 'review',
      job: downloading
    })
    assert.deepEqual(subject.published.at(-1), {
      type: 'arm-changed',
      state: 'waiting-for-model',
      mode: 'review',
      job: downloading
    })

    subject.setSnapshot(liveSnapshot())
    subject.setJob(modelJob({ phase: 'installed', percentage: 100 }))
    assert.deepEqual(await subject.coordinator.refreshWaitingForModel(), {
      status: 'armed',
      mode: 'review'
    })
    assert.equal(subject.coordinator.mode, 'review')
    assert.deepEqual(subject.published.at(-1), {
      type: 'arm-changed',
      state: 'armed',
      mode: 'review'
    })
  })

  it('reports a selected failed model with finite sanitized recovery', async () => {
    const subject = createHarness()
    subject.setSnapshot(liveSnapshot({ usableNow: false }))
    subject.setJob(modelJob({ phase: 'failed', errorCode: 'INSTALL_FAILED', retryable: true }))

    const result = await subject.coordinator.arm('review')
    assert.equal(result.status, 'error')
    assert.equal(result.code, 'BACKEND_NOT_READY')
    assert.deepEqual(subject.published.at(-1), {
      type: 'failed',
      sessionId: null,
      code: 'MODEL_INSTALL_FAILED',
      message: 'The selected local model is not ready. Retry its installation, then try again.',
      retryable: true
    })
  })

  it('binds exactly one production session only while armed, focused, and eligible', async () => {
    const subject = createHarness()
    assert.equal(await subject.coordinator.startIfEligible(), false)
    assert.equal(subject.starts, 0)

    await subject.coordinator.arm('insert')
    subject.setEligible(false)
    assert.equal(await subject.coordinator.startIfEligible(), false)
    assert.equal(subject.starts, 0)

    subject.setEligible(true)
    assert.equal(await subject.coordinator.startIfEligible(), true)
    assert.equal(subject.starts, 1)
    assert.equal(subject.coordinator.ownsSession('session-1'), true)
    assert.equal(await subject.coordinator.startIfEligible(), false)
    assert.equal(subject.starts, 1)
    assert.deepEqual(subject.published.at(-1), {
      type: 'pipeline-phase',
      sessionId: 'session-1',
      phase: 'starting'
    })
  })

  it('publishes ordered phases and a targeted transcript only for its owned session', async () => {
    const subject = createHarness()
    await subject.coordinator.arm('insert')
    await subject.coordinator.startIfEligible()
    subject.published.length = 0

    subject.coordinator.recordingStarted('foreign')
    subject.coordinator.transcribing('foreign')
    subject.coordinator.recordingStarted('session-1')
    subject.coordinator.transcribing('session-1')
    subject.coordinator.recordingStarted('session-1')
    subject.coordinator.finalizing('session-1')
    subject.coordinator.succeeded('foreign', 'forged')
    subject.coordinator.succeeded('session-1', 'private transcript')

    assert.deepEqual(subject.published, [
      { type: 'pipeline-phase', sessionId: 'session-1', phase: 'listening' },
      { type: 'pipeline-phase', sessionId: 'session-1', phase: 'transcribing' },
      { type: 'pipeline-phase', sessionId: 'session-1', phase: 'finalizing' },
      {
        type: 'succeeded',
        sessionId: 'session-1',
        mode: 'insert',
        text: 'private transcript'
      }
    ])
    assert.equal(subject.coordinator.ownsSession('session-1'), false)
    assert.equal(subject.coordinator.mode, 'insert')
  })

  it('maps finite failures, ignores foreign results, and can re-arm for retry', async () => {
    const subject = createHarness()
    await subject.coordinator.arm('review')
    await subject.coordinator.startIfEligible()
    subject.published.length = 0

    subject.coordinator.failed('foreign', 'PROVIDER_AUTH')
    assert.deepEqual(subject.published, [])
    subject.coordinator.failed('session-1', 'PROVIDER_AUTH')
    assert.deepEqual(subject.published, [
      {
        type: 'failed',
        sessionId: 'session-1',
        code: 'PROVIDER_AUTH',
        message: 'The speech provider needs a valid API key before you can try it.',
        retryable: false
      }
    ])
    assert.deepEqual(await subject.coordinator.retry(), { status: 'armed', mode: 'review' })
  })

  it('keeps cancellation session-scoped and leaves the Try mode armed', async () => {
    const subject = createHarness()
    await subject.coordinator.arm('review')
    await subject.coordinator.startIfEligible()
    subject.published.length = 0

    subject.coordinator.cancelled('foreign')
    assert.equal(subject.coordinator.ownsSession('session-1'), true)
    subject.coordinator.cancelled('session-1')
    assert.deepEqual(subject.published, [{ type: 'cancelled', sessionId: 'session-1' }])
    assert.equal(subject.coordinator.ownsSession('session-1'), false)
    assert.equal(subject.coordinator.mode, 'review')
  })

  it('releases a recovered Review once without publishing a Try transcript', async () => {
    const subject = createHarness()
    await subject.coordinator.arm('insert')
    await subject.coordinator.startIfEligible()
    subject.published.length = 0

    subject.coordinator.releasedForRecoveredReview('session-1')
    subject.coordinator.releasedForRecoveredReview('session-1')
    subject.coordinator.succeeded('session-1', 'must not reach onboarding')

    assert.deepEqual(subject.published, [{ type: 'cancelled', sessionId: 'session-1' }])
    assert.equal(subject.coordinator.ownsSession('session-1'), false)
  })

  it('Done, close, and disarm cancel only an owned live session', async () => {
    const done = createHarness()
    await done.coordinator.arm('insert')
    await done.coordinator.startIfEligible()
    assert.deepEqual(await done.coordinator.done(), { status: 'success' })
    assert.deepEqual(done.cancelled, ['session-1'])
    assert.equal(done.coordinator.mode, null)

    const closed = createHarness()
    await closed.coordinator.arm('review')
    await closed.coordinator.startIfEligible()
    assert.deepEqual(await closed.coordinator.windowClosed(), { status: 'success' })
    assert.deepEqual(closed.cancelled, ['session-1'])

    const idle = createHarness()
    await idle.coordinator.arm('review')
    assert.deepEqual(await idle.coordinator.disarm(), { status: 'success' })
    assert.deepEqual(idle.cancelled, [])
  })

  it('does not publish a second cancellation when production cancellation already did', async () => {
    const subject = createHarness()
    await subject.coordinator.arm('review')
    await subject.coordinator.startIfEligible()
    subject.published.length = 0
    subject.setCancel((sessionId) => subject.coordinator.cancelled(sessionId))

    assert.deepEqual(await subject.coordinator.done(), { status: 'success' })
    assert.deepEqual(
      subject.published.filter((event) => event.type === 'cancelled'),
      [{ type: 'cancelled', sessionId: 'session-1' }]
    )
  })

  it('cancels an accepted start that resolves after disarm without ever claiming it', async () => {
    const subject = createHarness()
    let resolveStart!: (result: ProductionRecordingStartResult) => void
    subject.setStart(
      () =>
        new Promise((resolve) => {
          resolveStart = resolve
        })
    )
    await subject.coordinator.arm('insert')
    const pending = subject.coordinator.startIfEligible()
    await subject.coordinator.disarm()
    resolveStart({ accepted: true, sessionId: 'late-session' })

    assert.equal(await pending, false)
    assert.equal(subject.coordinator.ownsSession('late-session'), false)
    assert.deepEqual(subject.cancelled, ['late-session'])
    assert.equal(
      subject.published.some(
        (event) => event.type === 'pipeline-phase' && event.sessionId === 'late-session'
      ),
      false
    )
  })

  it('maps trusted production start rejection without binding a session', async () => {
    const subject = createHarness()
    subject.setStart(async () => ({ accepted: false, code: 'MICROPHONE_BLOCKED' }))
    await subject.coordinator.arm('review')
    subject.published.length = 0

    assert.equal(await subject.coordinator.startIfEligible(), false)
    assert.equal(subject.coordinator.ownsSession('session-1'), false)
    assert.deepEqual(subject.published, [
      {
        type: 'failed',
        sessionId: null,
        code: 'MICROPHONE_BLOCKED',
        message: 'Microphone access is needed for this try. Enable it, then try again.',
        retryable: false
      }
    ])
  })
})
