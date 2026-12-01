import assert from 'node:assert/strict'
import test from 'node:test'

import { NoSpeechDetectedError } from '../src/main/features/transcription/providers/NoSpeechDetectedError.ts'
import { PartialLocalTranscriptError } from '../src/main/features/transcription/providers/PartialLocalTranscriptError.ts'
import { TranscriptionSessionIpcHandlers } from '../src/main/features/transcription/TranscriptionSessionIpcHandlers.ts'
import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'

interface RecoveryHarness {
  session: TranscriptionSessionService
  sessionId: string
  editorOpened: Array<{ text: string; historyItemId?: string; incomplete?: boolean }>
  presented: Array<{ level: string; text: string }>
  insertCalls: number
  run: () => Promise<void>
}

const createRecoveryHarness = (
  faults: {
    editorWindowThrows?: boolean
    requestExitThrows?: boolean
  },
  microphoneDisconnected = false,
  transcriptionError: Error = new PartialLocalTranscriptError('half a sentence'),
  stopAction: 'review' | 'insert' = 'review'
): RecoveryHarness => {
  const session = new TranscriptionSessionService()
  const start = session.beginStart('hotkey')
  assert.equal(start.accepted, true)
  const sessionId = start.sessionId!
  assert.equal(session.setStartContext(sessionId, null, false), true)
  assert.equal(session.markRecordingStarted(sessionId, 1), true)
  assert.equal(
    session.freezeStopAction(
      sessionId,
      stopAction,
      microphoneDisconnected ? 'microphone-disconnected' : null
    ),
    true
  )

  const editorOpened: RecoveryHarness['editorOpened'] = []
  const presented: RecoveryHarness['presented'] = []
  let insertCalls = 0
  const handler = new TranscriptionSessionIpcHandlers(
    {
      sendMessageToEditorOverlay: () => undefined,
      isEditorWindowFocusedAndVisible: () => false,
      createOrShowEditorWindow: (text: string, historyItemId?: string, incomplete?: boolean) => {
        if (faults.editorWindowThrows) throw new Error('window creation failed')
        editorOpened.push({ text, historyItemId, incomplete })
      },
      closeEditorWindow: () => undefined,
      broadcastMessage: () => undefined
    } as never,
    {
      convertAudioToWav16kHz: async () => undefined,
      hasAudibleContent: async () => true
    } as never,
    {
      transcribeAndRewrite: async () => {
        throw transcriptionError
      }
    } as never,
    {
      addHistoryItem: async () => ({ id: 'history-id' })
    } as never,
    session,
    {
      requestExit: async () => {
        if (faults.requestExitThrows) throw new Error('overlay exit failed')
        return { hiddenAt: 50 }
      },
      presentMessage: (_sessionId: string, level: string, text: string) => {
        presented.push({ level, text })
      }
    } as never,
    {
      insert: async () => {
        insertCalls += 1
      }
    },
    { record: () => undefined },
    { completed: () => undefined, failed: () => undefined }
  )

  const run = (): Promise<void> =>
    (
      handler as unknown as {
        processAudio(sessionId: string, buffer: Buffer): Promise<void>
      }
    ).processAudio(sessionId, Buffer.from([1, 2, 3]))

  return {
    session,
    sessionId,
    editorOpened,
    presented,
    get insertCalls() {
      return insertCalls
    },
    run
  }
}

test('a completed local take with no speech shows the specific warning copy', async () => {
  const subject = createRecoveryHarness({}, false, new NoSpeechDetectedError())
  await subject.run()

  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.presented, [
    {
      level: 'warning',
      text: 'No speech was detected. Try again and speak a little longer.'
    }
  ])
  assert.equal(subject.session.getPhase(), 'message')
})

test('a rescued transcript reaches Review marked incomplete and the session ends idle', async () => {
  const subject = createRecoveryHarness({})
  await subject.run()

  assert.deepEqual(subject.editorOpened, [
    { text: 'half a sentence', historyItemId: 'history-id', incomplete: true }
  ])
  assert.deepEqual(subject.presented, [])
  assert.equal(subject.session.getPhase(), 'idle')
})

test('a partial transcript overrides an Insert request: Review opens and nothing is pasted', async () => {
  // Text that stops mid-sentence must be seen before it is used. Even though the
  // user asked for Stop & Insert, a rescued partial result goes to Review and the
  // external-insert adapter is never reached.
  const subject = createRecoveryHarness(
    {},
    false,
    new PartialLocalTranscriptError('half a sentence'),
    'insert'
  )
  await subject.run()

  assert.equal(subject.insertCalls, 0)
  assert.deepEqual(subject.editorOpened, [
    { text: 'half a sentence', historyItemId: 'history-id', incomplete: true }
  ])
  assert.deepEqual(subject.presented, [])
  assert.equal(subject.session.getPhase(), 'idle')
})

test('a partial transcript after microphone disconnect reaches incomplete Review then the warning card', async () => {
  const subject = createRecoveryHarness({}, true)
  await subject.run()

  assert.deepEqual(subject.editorOpened, [
    { text: 'half a sentence', historyItemId: 'history-id', incomplete: true }
  ])
  assert.deepEqual(subject.presented, [
    {
      level: 'warning',
      text: 'Microphone disconnected, dictation stopped and your text is in Review'
    }
  ])
  assert.equal(subject.session.getPhase(), 'message')
})

test('a Review window that fails to open still terminates the session with a message', async () => {
  const subject = createRecoveryHarness({ editorWindowThrows: true })
  // The promise must resolve: processAudio runs unawaited in production, so a
  // rejection here would be unhandled and the session would stay in finalizing.
  await subject.run()

  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.presented, [
    { level: 'error', text: 'Review could not be opened. Your text was saved to History.' }
  ])
  assert.equal(subject.session.getPhase(), 'message')
})

test('an overlay exit that keeps failing still releases the session state', async () => {
  const subject = createRecoveryHarness({ requestExitThrows: true })
  await subject.run()

  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.presented, [])
  assert.equal(subject.session.getPhase(), 'idle')
})

test('the carrier exposes the partial text without leaking upstream detail', () => {
  const error = new PartialLocalTranscriptError('half a sentence')
  assert.ok(error instanceof Error)
  assert.equal(error.partialTranscript, 'half a sentence')
  assert.equal(error.message, 'Local transcription timed out.')
  assert.equal(error.name, 'PartialLocalTranscriptError')
  // No exit code, signal, path, or stderr may ride along.
  assert.deepEqual(Object.keys(error).sort(), ['name', 'partialTranscript'])
})

interface MicrophoneDisconnectHarness {
  session: TranscriptionSessionService
  sessionId: string
  editorOpened: string[]
  messages: Array<{ level: string; text: string }>
  events: string[]
  transcriptions: number
  run: () => Promise<void>
}

const createMicrophoneDisconnectHarness = (hasAudio: boolean): MicrophoneDisconnectHarness => {
  const session = new TranscriptionSessionService()
  const start = session.beginStart('hotkey')
  assert.equal(start.accepted, true)
  const sessionId = start.sessionId!
  assert.equal(session.setStartContext(sessionId, null, false), true)
  assert.equal(session.markRecordingStarted(sessionId, 1), true)
  assert.equal(session.freezeStopAction(sessionId, 'review', 'microphone-disconnected'), true)

  const editorOpened: string[] = []
  const messages: Array<{ level: string; text: string }> = []
  const events: string[] = []
  let transcriptions = 0
  const handler = new TranscriptionSessionIpcHandlers(
    {
      sendMessageToEditorOverlay: () => undefined,
      isEditorWindowFocusedAndVisible: () => false,
      createOrShowEditorWindow: (text: string) => {
        editorOpened.push(text)
        events.push('review-opened')
      },
      closeEditorWindow: () => undefined,
      broadcastMessage: () => undefined
    } as never,
    {
      convertAudioToWav16kHz: async () => undefined,
      hasAudibleContent: async () => hasAudio
    } as never,
    {
      transcribeAndRewrite: async () => {
        transcriptions += 1
        return 'audio before disconnect'
      }
    } as never,
    {
      addHistoryItem: async () => ({ id: 'history-id' })
    } as never,
    session,
    {
      requestExit: async () => {
        events.push('overlay-exited')
        return { hiddenAt: 50 }
      },
      presentMessage: (_sessionId: string, level: string, text: string) => {
        messages.push({ level, text })
        events.push('message-presented')
      }
    } as never,
    { insert: async () => undefined },
    { record: () => undefined },
    { completed: () => undefined, failed: () => undefined }
  )

  return {
    session,
    sessionId,
    editorOpened,
    messages,
    events,
    get transcriptions() {
      return transcriptions
    },
    run: (): Promise<void> =>
      (
        handler as unknown as {
          processAudio(sessionId: string, buffer: Buffer): Promise<void>
        }
      ).processAudio(sessionId, Buffer.from([1, 2, 3]))
  }
}

test('pre-drop audio opens Review once, then shows the finite microphone-disconnect card', async () => {
  const subject = createMicrophoneDisconnectHarness(true)
  await subject.run()

  assert.deepEqual(subject.editorOpened, ['audio before disconnect'])
  assert.deepEqual(subject.messages, [
    {
      level: 'warning',
      text: 'Microphone disconnected, dictation stopped and your text is in Review'
    }
  ])
  assert.deepEqual(subject.events, ['overlay-exited', 'review-opened', 'message-presented'])
  assert.equal(subject.transcriptions, 1)
  assert.equal(subject.session.getPhase(), 'message')
})

test('an empty disconnect capture shows a sanitized finite card and never opens Review', async () => {
  const subject = createMicrophoneDisconnectHarness(false)
  await subject.run()

  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.messages, [
    {
      level: 'warning',
      text: 'Microphone disconnected before any audio was captured.'
    }
  ])
  assert.deepEqual(subject.events, ['overlay-exited', 'message-presented'])
  assert.equal(subject.transcriptions, 0)
  assert.equal(subject.session.getPhase(), 'message')
})
