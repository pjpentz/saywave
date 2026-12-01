import assert from 'node:assert/strict'
import test from 'node:test'

import type { OnboardingTryErrorCode } from '../src/common/types/onboarding.ts'
import { TranscriptionSessionIpcHandlers } from '../src/main/features/transcription/TranscriptionSessionIpcHandlers.ts'
import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'
import { TranscriptionProviderFailure } from '../src/main/features/transcription/providers/ITranscriptionProvider.ts'

interface Harness {
  handler: TranscriptionSessionIpcHandlers
  session: TranscriptionSessionService
  sessionId: string
  inserted: Array<{ sessionId: string; text: string; notBefore: number }>
  editorOpened: string[]
  historyWrites: string[]
  tryEvents: string[]
  failures: OnboardingTryErrorCode[]
  requestExits: string[]
  messages: Array<{ level: string; text: string }>
  recoveredReviews: string[]
}

const createHarness = (
  mode: 'insert' | 'review',
  options: { transcriptionFailure?: unknown; microphoneDisconnected?: boolean } = {}
): Harness => {
  const session = new TranscriptionSessionService()
  const start = session.beginStart('hotkey')
  assert.equal(start.accepted, true)
  const sessionId = start.sessionId!
  assert.equal(session.setStartContext(sessionId, null, false), true)
  assert.equal(session.markRecordingStarted(sessionId, 1), true)
  assert.equal(
    session.freezeStopAction(
      sessionId,
      options.microphoneDisconnected ? 'review' : mode,
      options.microphoneDisconnected ? 'microphone-disconnected' : null
    ),
    true
  )

  const inserted: Harness['inserted'] = []
  const editorOpened: string[] = []
  const historyWrites: string[] = []
  const tryEvents: string[] = []
  const failures: OnboardingTryErrorCode[] = []
  const requestExits: string[] = []
  const messages: Harness['messages'] = []
  const recoveredReviews: string[] = []
  let ownsSession = true
  const onboardingTry = {
    mode,
    ownsSession: (candidate: string) => ownsSession && candidate === sessionId,
    transcribing: (candidate: string) => tryEvents.push(`transcribing:${candidate}`),
    finalizing: (candidate: string) => tryEvents.push(`finalizing:${candidate}`),
    succeeded: (candidate: string, text: string) =>
      tryEvents.push(`succeeded:${candidate}:${text}`),
    failed: (_candidate: string, code: OnboardingTryErrorCode) => failures.push(code),
    releasedForRecoveredReview: (candidate: string) => {
      if (!ownsSession || candidate !== sessionId) return
      ownsSession = false
      recoveredReviews.push(candidate)
    }
  }

  const handler = new TranscriptionSessionIpcHandlers(
    {
      sendMessageToEditorOverlay: () => undefined,
      isEditorWindowFocusedAndVisible: () => false,
      createOrShowEditorWindow: (text: string) => editorOpened.push(text),
      closeEditorWindow: () => undefined,
      broadcastMessage: () => undefined
    } as never,
    {
      convertAudioToWav16kHz: async () => undefined,
      hasAudibleContent: async () => true
    } as never,
    {
      transcribeAndRewrite: async () => {
        if (options.transcriptionFailure) throw options.transcriptionFailure
        return 'Production Try transcript'
      }
    } as never,
    {
      addHistoryItem: async (text: string) => {
        historyWrites.push(text)
        return { id: 'history-id' }
      }
    } as never,
    session,
    {
      requestExit: async (candidate: string) => {
        requestExits.push(candidate)
        return { hiddenAt: 50 }
      },
      presentMessage: (_sessionId: string, level: string, text: string) => {
        messages.push({ level, text })
      }
    } as never,
    {
      insert: async (request: { sessionId: string; text: string; notBefore: number }) => {
        inserted.push(request)
      }
    },
    { record: () => undefined },
    { completed: () => undefined, failed: () => undefined },
    onboardingTry as never
  )

  return {
    handler,
    session,
    sessionId,
    inserted,
    editorOpened,
    historyWrites,
    tryEvents,
    failures,
    requestExits,
    messages,
    recoveredReviews
  }
}

const runAdmittedAudio = async (subject: Harness): Promise<void> => {
  await (
    subject.handler as unknown as {
      processAudio(sessionId: string, buffer: Buffer): Promise<void>
    }
  ).processAudio(subject.sessionId, Buffer.from([1, 2, 3]))
}

test('production Try Insert uses the normal pipeline and targets only the onboarding rehearsal', async () => {
  const subject = createHarness('insert')
  await runAdmittedAudio(subject)

  assert.deepEqual(subject.inserted, [
    {
      sessionId: subject.sessionId,
      text: 'Production Try transcript',
      notBefore: 170
    }
  ])
  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.historyWrites, [])
  assert.deepEqual(subject.tryEvents, [
    `finalizing:${subject.sessionId}`,
    `succeeded:${subject.sessionId}:Production Try transcript`
  ])
  assert.equal(subject.session.getPhase(), 'idle')
})

test('production Try Review returns the transcript only to onboarding without history or Editor', async () => {
  const subject = createHarness('review')
  await runAdmittedAudio(subject)

  assert.deepEqual(subject.inserted, [])
  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.historyWrites, [])
  assert.deepEqual(subject.tryEvents, [
    `finalizing:${subject.sessionId}`,
    `succeeded:${subject.sessionId}:Production Try transcript`
  ])
  assert.equal(subject.session.getPhase(), 'idle')
})

test('microphone disconnect sends either Try mode to one recovered Review and one warning card', async () => {
  for (const mode of ['insert', 'review'] as const) {
    const subject = createHarness(mode, { microphoneDisconnected: true })
    await runAdmittedAudio(subject)

    assert.deepEqual(subject.inserted, [])
    assert.deepEqual(subject.editorOpened, ['Production Try transcript'])
    assert.deepEqual(subject.historyWrites, ['Production Try transcript'])
    assert.deepEqual(subject.recoveredReviews, [subject.sessionId])
    assert.deepEqual(subject.messages, [
      {
        level: 'warning',
        text: 'Microphone disconnected, dictation stopped and your text is in Review'
      }
    ])
    assert.deepEqual(subject.tryEvents, [])
    assert.deepEqual(subject.failures, [])
    assert.equal(subject.session.getPhase(), 'message')
  }
})

test('production Try failures are sanitized, exit the overlay, and stay in onboarding', async () => {
  const subject = createHarness('review', {
    transcriptionFailure: new Error('raw upstream details')
  })
  await runAdmittedAudio(subject)

  assert.deepEqual(subject.inserted, [])
  assert.deepEqual(subject.editorOpened, [])
  assert.deepEqual(subject.historyWrites, [])
  assert.deepEqual(subject.failures, ['TRANSCRIPTION_FAILED'])
  assert.deepEqual(subject.requestExits, [subject.sessionId])
  assert.equal(subject.session.getPhase(), 'idle')
})

test('production Try maps finite provider failures to their inline recovery code', async () => {
  const cases = [
    ['AUTH', 'PROVIDER_AUTH'],
    ['BILLING', 'PROVIDER_BILLING'],
    ['NETWORK', 'PROVIDER_NETWORK'],
    ['TIMEOUT', 'PROVIDER_TIMEOUT']
  ] as const

  for (const [providerCode, expectedCode] of cases) {
    const subject = createHarness('review', {
      transcriptionFailure: new TranscriptionProviderFailure(providerCode)
    })
    await runAdmittedAudio(subject)
    assert.deepEqual(subject.failures, [expectedCode])
    assert.deepEqual(subject.requestExits, [subject.sessionId])
    assert.equal(subject.session.getPhase(), 'idle')
  }
})
