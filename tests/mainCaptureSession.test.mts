import assert from 'node:assert/strict'
import test from 'node:test'

import { ipcMain } from 'electron'

import { IpcChannels } from '../src/common/ipcEvents.ts'
import { SILENT_VOICE_FEATURES, type VoiceFeatures } from '../src/common/voiceFeatures.ts'
import type {
  CaptureStartResult,
  CaptureStopResult
} from '../src/main/features/transcription/capture/CaptureService.ts'
import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'
import {
  V2OverlayController,
  type SessionCapture
} from '../src/main/services/overlay/V2OverlayController.ts'

interface TestIpcMain {
  __listeners: Map<string, Array<(event: unknown, payload?: unknown) => void>>
  __reset(): void
}

const testIpcMain = ipcMain as unknown as TestIpcMain
const emit = (channel: string, payload?: unknown): void => {
  for (const listener of testIpcMain.__listeners.get(channel) ?? []) listener({}, payload)
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await new Promise((resolve) => setImmediate(resolve))
}

const LIVE: CaptureStartResult = { status: 'live', startedAt: 1234, sampleRate: 16000 }

class FakeSessionCapture implements SessionCapture {
  public calls: string[] = []
  public startResult: CaptureStartResult = LIVE
  public holdStart = false
  public holdStop = false
  public rejectStop = false
  private liveSessionId: string | null = null
  private inputLost = false
  private readonly startResolvers = new Map<string, (result: CaptureStartResult) => void>()
  private stopResolver: (() => void) | null = null
  private readonly lossListeners = new Set<(sessionId: string) => void>()
  private readonly featureListeners = new Set<
    (sessionId: string, features: VoiceFeatures) => void
  >()

  public start(sessionId: string): Promise<CaptureStartResult> {
    this.calls.push(`start:${sessionId}`)
    if (this.holdStart) {
      return new Promise((resolve) => {
        this.startResolvers.set(sessionId, (result) => {
          if (result.status === 'live') this.liveSessionId = sessionId
          resolve(result)
        })
      })
    }
    if (this.startResult.status === 'live') this.liveSessionId = sessionId
    return Promise.resolve(this.startResult)
  }

  public finishStart(sessionId: string, result: CaptureStartResult = LIVE): void {
    this.startResolvers.get(sessionId)?.(result)
    this.startResolvers.delete(sessionId)
  }

  public stop(sessionId: string): Promise<CaptureStopResult> | null {
    this.calls.push(`stop:${sessionId}`)
    if (this.liveSessionId !== sessionId) return null
    this.liveSessionId = null
    if (this.rejectStop) return Promise.reject(new Error('unit refused to stop'))
    const result: CaptureStopResult = {
      wav: Buffer.from(`wav:${sessionId}`),
      audioBytes: 4,
      inputLost: this.inputLost
    }
    if (!this.holdStop) return Promise.resolve(result)
    return new Promise((resolve) => {
      this.stopResolver = () => resolve(result)
    })
  }

  public finishStop(): void {
    this.stopResolver?.()
    this.stopResolver = null
  }

  public async cancel(sessionId: string): Promise<void> {
    this.calls.push(`cancel:${sessionId}`)
    if (this.liveSessionId === sessionId) this.liveSessionId = null
  }

  public onInputLoss(listener: (sessionId: string) => void): () => void {
    this.lossListeners.add(listener)
    return () => this.lossListeners.delete(listener)
  }

  public onVoiceFeatures(
    listener: (sessionId: string, features: VoiceFeatures) => void
  ): () => void {
    this.featureListeners.add(listener)
    return () => this.featureListeners.delete(listener)
  }

  public loseInput(sessionId: string): void {
    this.inputLost = true
    for (const listener of this.lossListeners) listener(sessionId)
  }

  public emitFeatures(sessionId: string, features: VoiceFeatures): void {
    for (const listener of this.featureListeners) listener(sessionId, features)
  }
}

interface Harness {
  controller: V2OverlayController
  sessionService: TranscriptionSessionService
  capture: FakeSessionCapture
  sent: Array<{ channel: string; payload: unknown }>
  submissions: Array<{ sessionId: string; wav: string; releasedAtSubmit: boolean }>
  scopeEvents: string[]
  hidden: number
  start(): Promise<string>
  messages(): Array<{ level: string; text: string }>
  dispose(): void
}

const createHarness = (
  options: {
    modelAvailable?: boolean
    microphone?: 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown'
    transcriptionUsable?: boolean
    recommendedMessage?: string
    tryHandlesFailures?: boolean
    /** Leaves the overlay's readiness handshake to the test, so captures can go live before it. */
    deferReady?: boolean
  } = {}
): Harness => {
  testIpcMain.__reset()
  const sent: Harness['sent'] = []
  const submissions: Harness['submissions'] = []
  const scopeEvents: string[] = []
  const state = { hidden: 0 }
  const windowManager = {
    assertTrustedOverlayRenderer: () => undefined,
    setV2RendererFailureHandler: () => undefined,
    setV2InteractiveChangeHandler: () => undefined,
    setV2GlobalPointerHandlers: () => undefined,
    setV2NativeWindowOffsetter: () => undefined,
    setV2FocusedWindowBoundsProvider: () => undefined,
    createV2OverlayWindow: () => undefined,
    setV2OverlayMenuBounds: () => undefined,
    setV2OverlayPillHitTestingEnabled: () => undefined,
    showV2Overlay: () => undefined,
    hideV2Overlay: () => {
      state.hidden += 1
    },
    sendMessageToEditorOverlay: (channel: string, payload: unknown) =>
      sent.push({ channel, payload }),
    getV2OverlayMetrics: () => null
  }
  const sessionService = new TranscriptionSessionService()
  const capture = new FakeSessionCapture()
  const controller = new V2OverlayController(
    windowManager as never,
    sessionService,
    {
      warmFocusedWindowLookup: () => undefined,
      getFrontmostApplicationWindowBounds: () => null,
      isPrimaryMouseButtonPressed: () => false,
      offsetWindowFrame: () => false
    } as never,
    () => 0
  )
  controller.setMainCapture({
    capture,
    readiness: {
      hasAvailableSelectedTranscriptionModel: async () => options.modelAvailable ?? true,
      getReadiness: async () => ({
        transcription: {
          provider: 'local',
          modelId: 'model',
          usable: options.transcriptionUsable ?? true,
          state: 'ready',
          message: ''
        },
        microphone: options.microphone ?? 'granted',
        recommendedMessage: options.recommendedMessage ?? 'Install a model first'
      })
    },
    audioSink: {
      submit: (sessionId, wav) =>
        submissions.push({
          sessionId,
          wav: wav.toString(),
          releasedAtSubmit: sessionService.getSession(sessionId)?.audioReleased === true
        })
    }
  })
  controller.setRecordingScopeHandlers(
    (sessionId) => scopeEvents.push(`started:${sessionId}`),
    (sessionId, outcome, errorCode) => {
      scopeEvents.push(`${outcome}:${sessionId}${errorCode ? `:${errorCode}` : ''}`)
      return outcome === 'failed' && options.tryHandlesFailures === true
    }
  )
  controller.prepare()
  if (!options.deferReady) emit(IpcChannels.OVERLAY_V2_READY)
  // Overlay exits resolve through their acknowledgement timeout otherwise.
  emit(IpcChannels.OVERLAY_EXIT_COMPLETE, { sessionId: 'never' })
  return {
    controller,
    sessionService,
    capture,
    sent,
    submissions,
    scopeEvents,
    get hidden() {
      return state.hidden
    },
    start: async () => {
      const started = sessionService.beginStart('hotkey')
      assert.ok(started.sessionId)
      controller.prepareCapture(started.sessionId)
      sessionService.setStartContext(started.sessionId, null, false)
      assert.equal(await controller.requestStart(null, 'hotkey', started.sessionId), true)
      return started.sessionId
    },
    messages: () =>
      sent
        .filter(
          (message) =>
            message.channel === IpcChannels.TRANSCRIPTION_ERROR ||
            message.channel === IpcChannels.TRANSCRIPTION_WARNING
        )
        .map((message) => {
          const payload = message.payload as { level: string; text: string }
          return { level: payload.level, text: payload.text }
        }),
    dispose: () => {
      controller.dispose()
      testIpcMain.__reset()
    }
  }
}

const channelsSent = (harness: Harness, channel: string): unknown[] =>
  harness.sent.filter((message) => message.channel === channel).map((message) => message.payload)

test('a missing transcription model shows the readiness message and never opens the microphone', async () => {
  const harness = createHarness({
    modelAvailable: false,
    transcriptionUsable: false,
    recommendedMessage: 'Install a transcription model in Settings'
  })
  try {
    const sessionId = await harness.start()
    await settle()
    assert.deepEqual(harness.capture.calls, [])
    assert.deepEqual(harness.messages(), [
      { level: 'error', text: 'Install a transcription model in Settings' }
    ])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'message')
    assert.deepEqual(harness.scopeEvents, [`failed:${sessionId}:TRANSCRIPTION_FAILED`])
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [])
  } finally {
    harness.dispose()
  }
})

test('a blocked microphone shows the blocked-microphone message with the blocked code', async () => {
  const harness = createHarness({ microphone: 'denied' })
  harness.capture.startResult = { status: 'failed', code: 'MICROPHONE_BLOCKED' }
  try {
    const sessionId = await harness.start()
    await settle()
    assert.deepEqual(harness.messages(), [
      {
        level: 'error',
        text: 'Microphone access is blocked, allow Saywave in System Settings, then try dictating again'
      }
    ])
    assert.deepEqual(harness.scopeEvents, [`failed:${sessionId}:MICROPHONE_BLOCKED`])
  } finally {
    harness.dispose()
  }
})

test('a cancel while the device is opening releases it and shows nothing', async () => {
  const harness = createHarness()
  harness.capture.holdStart = true
  try {
    const sessionId = await harness.start()
    await settle()
    assert.deepEqual(harness.capture.calls, [`start:${sessionId}`])
    harness.controller.requestCancel()
    assert.equal(harness.sessionService.getPhase(), 'idle')
    assert.ok(harness.capture.calls.includes(`cancel:${sessionId}`))

    // The device still comes up after the cancel; it must be released again, silently.
    harness.capture.finishStart(sessionId, LIVE)
    await settle()
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [])
    assert.deepEqual(harness.messages(), [])
    assert.equal(harness.capture.calls.filter((call) => call === `cancel:${sessionId}`).length, 2)
    assert.equal(harness.sessionService.getPhase(), 'idle')
    assert.deepEqual(harness.scopeEvents, [`cancelled:${sessionId}`])
  } finally {
    harness.dispose()
  }
})

test('the overlay hears the device go live before the foreground lookup resolves, and only once', async () => {
  const harness = createHarness()
  try {
    // The hotkey path opens the device first and asks for the start only after the
    // foreground-app lookup; here that lookup never resolves until we say so.
    const started = harness.sessionService.beginStart('hotkey')
    assert.ok(started.sessionId)
    const sessionId = started.sessionId
    harness.controller.prepareCapture(sessionId)
    await settle()

    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [
      { sessionId, startedAt: 1234 }
    ])
    assert.deepEqual(channelsSent(harness, IpcChannels.START_RECORDING), [])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'starting')

    harness.sessionService.setStartContext(sessionId, null, false)
    assert.equal(await harness.controller.requestStart(null, 'hotkey', sessionId), true)
    await settle()

    assert.equal(channelsSent(harness, IpcChannels.START_RECORDING).length, 1)
    assert.equal(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE).length, 1)
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'recording')
    assert.equal(harness.sessionService.getSession(sessionId)?.startedAt, 1234)
    assert.deepEqual(harness.scopeEvents, [`started:${sessionId}`])
  } finally {
    harness.dispose()
  }
})

test('a device live before the readiness handshake is announced right after it, with the lookup still pending', async () => {
  const harness = createHarness({ deferReady: true })
  try {
    const started = harness.sessionService.beginStart('hotkey')
    assert.ok(started.sessionId)
    const sessionId = started.sessionId
    harness.controller.prepareCapture(sessionId)
    await settle()
    assert.deepEqual(harness.capture.calls, [`start:${sessionId}`])
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [])

    emit(IpcChannels.OVERLAY_V2_READY)
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [
      { sessionId, startedAt: 1234 }
    ])
    assert.deepEqual(channelsSent(harness, IpcChannels.START_RECORDING), [])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'starting')

    harness.sessionService.setStartContext(sessionId, null, false)
    assert.equal(await harness.controller.requestStart(null, 'hotkey', sessionId), true)
    await settle()
    assert.equal(channelsSent(harness, IpcChannels.START_RECORDING).length, 1)
    assert.equal(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE).length, 1)
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'recording')
  } finally {
    harness.dispose()
  }
})

test('a session cancelled before the readiness handshake is never announced live', async () => {
  const harness = createHarness({ deferReady: true })
  try {
    const started = harness.sessionService.beginStart('hotkey')
    assert.ok(started.sessionId)
    const sessionId = started.sessionId
    harness.controller.prepareCapture(sessionId)
    await settle()
    harness.controller.requestCancel()
    assert.equal(harness.sessionService.getPhase(), 'idle')

    emit(IpcChannels.OVERLAY_V2_READY)
    await settle()
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [])
    assert.deepEqual(harness.messages(), [])
    assert.ok(harness.capture.calls.includes(`cancel:${sessionId}`))
    assert.deepEqual(harness.scopeEvents, [`cancelled:${sessionId}`])
  } finally {
    harness.dispose()
  }
})

test('recording-live announced after the handshake precedes the start and is not repeated after it', async () => {
  const harness = createHarness({ deferReady: true })
  try {
    const started = harness.sessionService.beginStart('hotkey')
    assert.ok(started.sessionId)
    const sessionId = started.sessionId
    harness.controller.prepareCapture(sessionId)
    await settle()
    harness.sessionService.setStartContext(sessionId, null, false)
    // The start waits on readiness exactly as it does behind a slow first overlay load.
    const startRequest = harness.controller.requestStart(null, 'hotkey', sessionId)
    emit(IpcChannels.OVERLAY_V2_READY)
    assert.equal(await startRequest, true)
    await settle()

    const order = harness.sent
      .map((message) => message.channel)
      .filter(
        (channel) =>
          channel === IpcChannels.OVERLAY_RECORDING_LIVE || channel === IpcChannels.START_RECORDING
      )
    assert.deepEqual(order, [IpcChannels.OVERLAY_RECORDING_LIVE, IpcChannels.START_RECORDING])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'recording')
    assert.equal(harness.sessionService.getSession(sessionId)?.startedAt, 1234)
  } finally {
    harness.dispose()
  }
})

test('a live capture marks the session recording and hands audio over only after the device drains', async () => {
  const harness = createHarness()
  harness.capture.holdStop = true
  try {
    const sessionId = await harness.start()
    await settle()
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_RECORDING_LIVE), [
      { sessionId, startedAt: 1234 }
    ])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'recording')
    assert.equal(harness.sessionService.getSession(sessionId)?.startedAt, 1234)
    assert.deepEqual(harness.scopeEvents, [`started:${sessionId}`])

    harness.controller.requestStop('insert')
    assert.deepEqual(channelsSent(harness, IpcChannels.STOP_RECORDING), [{ sessionId }])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'processing')
    await settle()
    assert.deepEqual(harness.submissions, [], 'audio must wait for the device to drain')

    harness.capture.finishStop()
    await settle()
    assert.deepEqual(harness.submissions, [
      { sessionId, wav: `wav:${sessionId}`, releasedAtSubmit: true }
    ])
  } finally {
    harness.dispose()
  }
})

test('microphone loss mid-dictation stops the recording and routes it to Review', async () => {
  const harness = createHarness()
  try {
    const sessionId = await harness.start()
    await settle()
    harness.capture.loseInput(sessionId)
    const session = harness.sessionService.getSession(sessionId)
    assert.equal(session?.stopAction, 'review')
    assert.equal(session?.terminationReason, 'microphone-disconnected')
    await settle()
    assert.ok(harness.capture.calls.includes(`stop:${sessionId}`))
    assert.deepEqual(harness.submissions, [
      { sessionId, wav: `wav:${sessionId}`, releasedAtSubmit: true }
    ])
    // A second loss report for the same session changes nothing.
    harness.capture.loseInput(sessionId)
    assert.equal(harness.sessionService.getSession(sessionId)?.stopAction, 'review')
  } finally {
    harness.dispose()
  }
})

test('voice features reach the overlay only for the current session', async () => {
  const harness = createHarness()
  try {
    const sessionId = await harness.start()
    await settle()
    const features = { ...SILENT_VOICE_FEATURES, level: 0.5, speechActive: true }
    harness.capture.emitFeatures(sessionId, features)
    harness.capture.emitFeatures('stale-session', features)
    assert.deepEqual(channelsSent(harness, IpcChannels.OVERLAY_VOICE_FEATURES), [
      { sessionId, features }
    ])
  } finally {
    harness.dispose()
  }
})

test('an onboarding Try that owns the failure gets the code and the overlay simply hides', async () => {
  const harness = createHarness({ modelAvailable: false, tryHandlesFailures: true })
  try {
    const sessionId = await harness.start()
    await settle()
    assert.deepEqual(harness.messages(), [])
    assert.equal(harness.sessionService.getPhase(), 'idle')
    assert.deepEqual(harness.scopeEvents, [`failed:${sessionId}:TRANSCRIPTION_FAILED`])
    assert.ok(harness.hidden >= 1)
  } finally {
    harness.dispose()
  }
})

test('input lost while the device was still opening ends the session in Review once live', async () => {
  const harness = createHarness()
  harness.capture.holdStart = true
  try {
    const sessionId = await harness.start()
    await settle()
    harness.capture.loseInput(sessionId)
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'starting')

    harness.capture.finishStart(sessionId, LIVE)
    await settle()
    const session = harness.sessionService.getSession(sessionId)
    assert.equal(session?.stopAction, 'review')
    assert.equal(session?.terminationReason, 'microphone-disconnected')
    // A Stop & Insert arriving afterwards cannot take the recovered take away from Review.
    harness.controller.requestStop('insert')
    assert.equal(harness.sessionService.getSession(sessionId)?.stopAction, 'review')
    await settle()
    assert.deepEqual(harness.submissions, [
      { sessionId, wav: `wav:${sessionId}`, releasedAtSubmit: true }
    ])
    assert.deepEqual(harness.scopeEvents, [`started:${sessionId}`, `processing:${sessionId}`])
  } finally {
    harness.dispose()
  }
})

test('a stop the device refuses never acknowledges release or submits audio', async () => {
  const harness = createHarness()
  harness.capture.rejectStop = true
  try {
    const sessionId = await harness.start()
    await settle()
    harness.controller.requestStop('insert')
    await settle()
    emit(IpcChannels.OVERLAY_EXIT_COMPLETE, { sessionId })
    await settle()
    assert.deepEqual(harness.submissions, [])
    assert.deepEqual(harness.messages(), [
      { level: 'error', text: 'Failed to process the dictation' }
    ])
    assert.equal(harness.sessionService.getSession(sessionId)?.phase, 'message')
    assert.equal(harness.sessionService.getSession(sessionId)?.audioReleased, false)
  } finally {
    harness.dispose()
  }
})
