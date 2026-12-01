import assert from 'node:assert/strict'
import test from 'node:test'

import { ipcMain } from 'electron'

import { IpcChannels } from '../src/common/ipcEvents.ts'
import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'
import { V2OverlayController } from '../src/main/services/overlay/V2OverlayController.ts'

interface TestIpcMain {
  __listeners: Map<string, Array<(event: unknown, payload?: unknown) => void>>
  __reset(): void
}

const testIpcMain = ipcMain as unknown as TestIpcMain

const emit = (channel: string, payload?: unknown): void => {
  for (const listener of testIpcMain.__listeners.get(channel) ?? []) listener({}, payload)
}

test('a main-owned capture start logs one durations-only StartTiming line', async () => {
  testIpcMain.__reset()
  const sent: Array<{ channel: string; payload: unknown }> = []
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
    sendMessageToEditorOverlay: (channel: string, payload: unknown) =>
      sent.push({ channel, payload }),
    getV2OverlayMetrics: () => null
  }
  const sessionService = new TranscriptionSessionService()
  // page ready, native show, model ready, capture live, acknowledged
  const clock = [140, 145, 150, 190, 191]
  const controller = new V2OverlayController(
    windowManager as never,
    sessionService,
    {
      warmFocusedWindowLookup: () => undefined,
      getFrontmostApplicationWindowBounds: () => null,
      isPrimaryMouseButtonPressed: () => false,
      offsetWindowFrame: () => false
    } as never,
    () => clock.shift() ?? 191
  )
  controller.setMainCapture({
    capture: {
      start: async () => ({ status: 'live', startedAt: 7, sampleRate: 16000 }),
      stop: () => null,
      cancel: async () => undefined,
      onInputLoss: () => () => undefined,
      onVoiceFeatures: () => () => undefined
    },
    readiness: {
      hasAvailableSelectedTranscriptionModel: async () => true,
      getReadiness: async () => {
        throw new Error('unused')
      }
    },
    audioSink: { submit: () => undefined }
  })
  const logged: string[] = []
  const originalLog = console.log
  console.log = (...parts: unknown[]): void => {
    const line = parts.map(String).join(' ')
    if (line.startsWith('[StartTiming]')) logged.push(line)
  }
  try {
    controller.prepare()
    emit(IpcChannels.OVERLAY_V2_READY)
    const started = sessionService.beginStart('hotkey')
    assert.ok(started.sessionId)
    assert.equal(
      await controller.requestStart(null, 'hotkey', started.sessionId, {
        hotkeyCallbackToInterceptorResolvedMs: 0.5,
        interceptorResolvedToSessionCreatedMs: 1.2,
        sessionCreatedToForegroundAppLookupStartMs: 0.5,
        hotkeyCallbackToForegroundAppLookupStartMs: 2.3,
        foregroundAppLookupMs: 60,
        foregroundAppLookupResolvedAtMs: 130
      }),
      true
    )
    for (let index = 0; index < 6; index += 1) await new Promise((resolve) => setImmediate(resolve))
    assert.equal(sessionService.getSession(started.sessionId)?.phase, 'recording')
    assert.equal(logged.length, 1)
    const durations = JSON.parse(logged[0]!.slice('[StartTiming] '.length)) as Record<
      string,
      number
    >
    assert.deepEqual(Object.keys(durations).sort(), [
      'foregroundAppLookupMs',
      'foregroundAppLookupResolutionToPageReadyMs',
      'getUserMediaCompletionToRecordingAcknowledgementMs',
      'hotkeyCallbackToForegroundAppLookupStartMs',
      'hotkeyCallbackToInterceptorResolvedMs',
      'interceptorResolvedToSessionCreatedMs',
      'modelReadyToGetUserMediaCompletionMs',
      'nativeShowToRendererStartReceiptMs',
      'pageReadyToNativeShowMs',
      'rendererStartReceiptToModelReadyMs',
      'sessionCreatedToForegroundAppLookupStartMs'
    ])
    assert.equal(durations.nativeShowToRendererStartReceiptMs, 0)
    assert.equal(durations.rendererStartReceiptToModelReadyMs, 5)
    assert.equal(durations.modelReadyToGetUserMediaCompletionMs, 40)
    assert.equal(durations.getUserMediaCompletionToRecordingAcknowledgementMs, 1)
    assert.ok(Object.values(durations).every((duration) => typeof duration === 'number'))
  } finally {
    console.log = originalLog
    controller.dispose()
    testIpcMain.__reset()
  }
})
