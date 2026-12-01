import assert from 'node:assert/strict'
import test from 'node:test'

import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'

const beginRecording = (service: TranscriptionSessionService): string => {
  const start = service.beginStart('hotkey')
  assert.equal(start.accepted, true)
  const sessionId = start.sessionId!
  assert.equal(service.setStartContext(sessionId, null, false), true)
  assert.equal(service.markRecordingStarted(sessionId, 1000), true)
  return sessionId
}

const stopAndReleaseAudio = (
  service: TranscriptionSessionService,
  sessionId: string,
  action: 'insert' | 'review' = 'insert'
): void => {
  assert.equal(service.freezeStopAction(sessionId, action), true)
  assert.equal(service.acknowledgeAudioReleased(sessionId, true, true), true)
}

test('session follows the accepted phase sequence and resets once', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  stopAndReleaseAudio(service, sessionId)
  assert.equal(service.acceptAudioBlob(sessionId), true)
  assert.equal(service.beginFinalization(sessionId), true)
  assert.equal(service.beginFinalization(sessionId), false)
  assert.equal(service.complete(sessionId), true)
  assert.equal(service.complete(sessionId), false)
  assert.equal(service.getPhase(), 'idle')
  assert.equal(service.getResetCount(sessionId), 1)
})

test('second starts are rejected during every non-idle phase', () => {
  const service = new TranscriptionSessionService()
  const starting = service.beginStart('tray')
  assert.equal(service.beginStart('hotkey').reason, 'active-session:starting')
  service.markRecordingStarted(starting.sessionId!, 1)
  assert.equal(service.beginStart('hotkey').reason, 'active-session:recording')
  service.freezeStopAction(starting.sessionId!, 'review')
  assert.equal(service.beginStart('hotkey').reason, 'active-session:processing')
  service.beginFinalization(starting.sessionId!)
  assert.equal(service.beginStart('hotkey').reason, 'active-session:finalizing')
  service.presentMessage(starting.sessionId!)
  assert.equal(service.beginStart('hotkey').reason, 'active-session:message')
})

test('message phase blocks overlap until the matching user action dismisses it', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  service.freezeStopAction(sessionId, 'insert')
  assert.equal(service.beginFinalization(sessionId), true)
  assert.equal(service.presentMessage(sessionId), true)
  assert.equal(service.complete(sessionId), false)
  assert.equal(service.dismissMessage('stale'), false)
  assert.equal(service.dismissMessage(sessionId), true)
  assert.equal(service.getPhase(), 'idle')
  assert.equal(service.beginStart('tray').accepted, true)
})

test('recording start failure becomes a dismissible message instead of resetting early', () => {
  const service = new TranscriptionSessionService()
  const start = service.beginStart('hotkey')
  assert.equal(service.markStartFailed(start.sessionId!), true)
  assert.equal(service.getPhase(), 'message')
  assert.equal(service.dismissMessage(start.sessionId!), true)
  assert.equal(service.beginStart('tray').accepted, true)
})

test('the first stop action is immutable', () => {
  const cases = [
    ['insert', 'review'],
    ['review', 'insert'],
    ['insert', 'insert']
  ] as const
  for (const [first, second] of cases) {
    const service = new TranscriptionSessionService()
    const sessionId = beginRecording(service)
    assert.equal(service.freezeStopAction(sessionId, first), true)
    assert.equal(service.freezeStopAction(sessionId, second), false)
    assert.equal(service.getSession(sessionId)?.stopAction, first)
  }
})

test('a microphone-disconnect stop is Review-only and remains a single transition', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  assert.equal(service.freezeStopAction(sessionId, 'review', 'microphone-disconnected'), true)
  assert.equal(service.freezeStopAction(sessionId, 'review', 'microphone-disconnected'), false)
  assert.equal(service.getSession(sessionId)?.stopAction, 'review')
  assert.equal(service.getSession(sessionId)?.terminationReason, 'microphone-disconnected')
})

test('cancellation invalidates starting, recording, and processing sessions', () => {
  for (const phase of ['starting', 'recording', 'processing'] as const) {
    const service = new TranscriptionSessionService()
    const start = service.beginStart('hotkey')
    const sessionId = start.sessionId!
    if (phase !== 'starting') service.markRecordingStarted(sessionId, 1)
    if (phase === 'processing') service.freezeStopAction(sessionId, 'insert')
    assert.equal(service.cancelCurrent().accepted, true)
    assert.equal(service.isCurrentAndNotCancelled(sessionId), false)
    assert.equal(service.beginFinalization(sessionId), false)
    assert.equal(service.getResetCount(sessionId), 1)
  }
})

test('cancellation aborts the signal captured by production transcription work', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  stopAndReleaseAudio(service, sessionId)
  const signal = service.getAbortSignal(sessionId)
  assert.ok(signal)
  assert.equal(signal.aborted, false)

  assert.equal(service.cancelCurrent().accepted, true)
  assert.equal(signal.aborted, true)
  assert.equal(service.getAbortSignal(sessionId), undefined)
})

test('stale completion cannot reset or mutate the next session', () => {
  const service = new TranscriptionSessionService()
  const staleId = beginRecording(service)
  service.freezeStopAction(staleId, 'insert')
  service.cancelCurrent()
  const next = service.beginStart('tray')
  assert.equal(next.accepted, true)
  assert.equal(service.beginFinalization(staleId), false)
  assert.equal(service.complete(staleId), false)
  assert.equal(service.getCurrent()?.sessionId, next.sessionId)
})

test('finalization is the deterministic non-cancellable commit point', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  service.freezeStopAction(sessionId, 'insert')
  assert.equal(service.beginFinalization(sessionId), true)
  assert.equal(service.cancelCurrent().reason, 'already-finalizing')
  assert.equal(service.complete(sessionId), true)
})

test('only a complete release acknowledgement can claim exactly one audio blob', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  assert.equal(service.freezeStopAction(sessionId, 'insert'), true)
  assert.equal(service.acceptAudioBlob(sessionId), false)
  assert.equal(service.acknowledgeAudioReleased(sessionId, true, false), false)
  assert.equal(service.acknowledgeAudioReleased(sessionId, true, true), true)
  assert.equal(service.acknowledgeAudioReleased(sessionId, true, true), false)
  assert.equal(service.acceptAudioBlob(sessionId), true)
  assert.equal(service.acceptAudioBlob(sessionId), false)
})

test('duplicate stop and cancellation events leave the original session terminally safe', () => {
  const service = new TranscriptionSessionService()
  const sessionId = beginRecording(service)
  assert.equal(service.freezeStopAction(sessionId, 'review'), true)
  assert.equal(service.freezeStopAction(sessionId, 'insert'), false)
  assert.equal(service.cancelCurrent().accepted, true)
  assert.equal(service.cancelCurrent().accepted, false)
  assert.equal(service.acknowledgeAudioReleased(sessionId, true, true), false)
  assert.equal(service.acceptAudioBlob(sessionId), false)
  assert.equal(service.getResetCount(sessionId), 1)
})

test('a stale asynchronous completion remains unable to finalize after a clean retry starts', () => {
  const service = new TranscriptionSessionService()
  const staleSessionId = beginRecording(service)
  stopAndReleaseAudio(service, staleSessionId)
  assert.equal(service.acceptAudioBlob(staleSessionId), true)
  assert.equal(service.cancelCurrent().accepted, true)
  const retry = service.beginStart('tray')
  assert.equal(retry.accepted, true)
  assert.equal(service.beginFinalization(staleSessionId), false)
  assert.equal(service.complete(staleSessionId), false)
  assert.equal(service.getCurrent()?.sessionId, retry.sessionId)
})
