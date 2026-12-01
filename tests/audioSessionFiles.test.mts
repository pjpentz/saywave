import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MAX_SESSION_AUDIO_BLOB_BYTES,
  claimSessionAudioBlob,
  createSessionAudioPaths,
  isSessionAudioBufferSizeAllowed
} from '../src/main/features/transcription/AudioSessionFiles.ts'
import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'

test('session audio paths are unique per attempt and stay inside the supplied temporary directory', () => {
  const first = createSessionAudioPaths('session-1', '/private/tmp/saywave-test', 'attempt-a')
  const second = createSessionAudioPaths('session-1', '/private/tmp/saywave-test', 'attempt-b')

  assert.match(first.rawPath, /^\/private\/tmp\/saywave-test\/saywave-session-1-attempt-a\.wav$/)
  assert.match(first.convertedPath, /attempt-a-16khz\.wav$/)
  assert.equal(first.transcriptPath, `${first.convertedPath}.txt`)
  assert.notEqual(first.rawPath, second.rawPath)
  assert.notEqual(first.convertedPath, second.convertedPath)
})

test('audio buffers larger than the boundary limit are rejected before filesystem processing', () => {
  assert.equal(isSessionAudioBufferSizeAllowed(new Uint8Array(0)), true)
  assert.equal(isSessionAudioBufferSizeAllowed(new Uint8Array(MAX_SESSION_AUDIO_BLOB_BYTES)), true)
  assert.equal(
    isSessionAudioBufferSizeAllowed(new Uint8Array(MAX_SESSION_AUDIO_BLOB_BYTES + 1)),
    false
  )
})

test('an oversized blob claims the session once so it can take the normal recoverable message path', () => {
  const service = new TranscriptionSessionService()
  const sessionId = service.beginStart('hotkey').sessionId!
  service.setStartContext(sessionId, null, false)
  service.markRecordingStarted(sessionId, 1)
  service.freezeStopAction(sessionId, 'insert')
  service.acknowledgeAudioReleased(sessionId, true, true)

  assert.equal(
    claimSessionAudioBlob(service, sessionId, new Uint8Array(MAX_SESSION_AUDIO_BLOB_BYTES + 1)),
    'oversized'
  )
  assert.equal(claimSessionAudioBlob(service, sessionId, new Uint8Array(1)), 'rejected')
  assert.equal(service.beginFinalization(sessionId), true)
  assert.equal(service.presentMessage(sessionId), true)
  assert.equal(service.getPhase(), 'message')
})
