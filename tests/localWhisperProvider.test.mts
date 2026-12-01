import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'

import {
  getLocalTranscriptionTimeoutMs,
  LocalWhisperProvider,
  type WhisperProcessPort
} from '../src/main/features/transcription/providers/LocalWhisperProvider.ts'
import { NoSpeechDetectedError } from '../src/main/features/transcription/providers/NoSpeechDetectedError.ts'
import { PartialLocalTranscriptError } from '../src/main/features/transcription/providers/PartialLocalTranscriptError.ts'
import { MAX_HISTORY_TEXT_LENGTH } from '../src/common/rendererPayloadValidation.ts'

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  readonly signals: Array<NodeJS.Signals | number | undefined> = []

  constructor(private readonly closeOnSignal: NodeJS.Signals | null = 'SIGTERM') {
    super()
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killed = true
    this.signals.push(signal)
    if (signal === this.closeOnSignal) queueMicrotask(() => this.emit('close', null, signal))
    return true
  }
}

const waitForProcessListeners = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const createProvider = (
  overrides: Partial<WhisperProcessPort> = {},
  child = new FakeChild(),
  timeoutMs?: number,
  terminationGraceMs?: number
): { provider: LocalWhisperProvider; child: FakeChild; spawned: string[][] } => {
  const spawned: string[][] = []
  const processPort: WhisperProcessPort = {
    platform: 'darwin',
    arch: 'arm64',
    isPackaged: false,
    appPath: '/workspace',
    resourcesPath: '/Contents/Resources',
    access: async () => undefined,
    size: async () => 44 + 30 * 16000 * 2,
    spawn(_command, args) {
      spawned.push([...args])
      return child as never
    },
    ...overrides
  }
  const provider = new LocalWhisperProvider({
    timeoutMs,
    terminationGraceMs,
    processPort,
    modelFileService: {
      getModelFilePath: () => '/models/ggml-base.en.bin',
      async getInstalledModels() {
        return []
      },
      async modelExists() {
        return false
      }
    }
  })
  return { provider, child, spawned }
}

test('resolves the development and unpacked Apple Silicon whisper CLI paths', async () => {
  const development = createProvider()
  assert.equal(
    await development.provider.resolveWhisperBinary(),
    '/workspace/resources/whisper/darwin-arm64/whisper-cli'
  )
  const packaged = createProvider({ isPackaged: true })
  assert.equal(
    await packaged.provider.resolveWhisperBinary(),
    '/Contents/Resources/whisper/darwin-arm64/whisper-cli'
  )
})

test('rejects missing, non-executable, and incompatible local Whisper runtimes before spawn', async () => {
  const missing = createProvider({
    async access() {
      throw new Error('not found')
    }
  })
  await assert.rejects(missing.provider.resolveWhisperBinary(), /missing or is not executable/)
  await assert.rejects(
    createProvider({ arch: 'x64' }).provider.resolveWhisperBinary(),
    /incompatible/
  )
  await assert.rejects(
    createProvider({ platform: 'linux' }).provider.resolveWhisperBinary(),
    /only on macOS Apple Silicon/
  )
})

test('returns parsed CLI stdout and never passes model or audio values through a shell', async () => {
  const { provider, child, spawned } = createProvider()
  const transcription = provider.transcribe('/audio/recording.wav')
  await waitForProcessListeners()
  child.stdout.write('[00:00:00.000 --> 00:00:01.000] Hello\n')
  child.stdout.write('[00:00:01.000 --> 00:00:02.000] world')
  child.emit('close', 0)
  assert.equal(await transcription, 'Hello world')
  assert.deepEqual(spawned[0], [
    '-m',
    '/models/ggml-base.en.bin',
    '-f',
    '/audio/recording.wav',
    '-l',
    'en',
    '-nt'
  ])
})

test('local Whisper returns the exact shared transcript limit and rejects larger output', async () => {
  const exact = createProvider()
  const exactResult = exact.provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  exact.child.stdout.write('x'.repeat(MAX_HISTORY_TEXT_LENGTH))
  exact.child.emit('close', 0)
  assert.equal(await exactResult, 'x'.repeat(MAX_HISTORY_TEXT_LENGTH))

  const oversized = createProvider()
  const oversizedResult = oversized.provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  oversized.child.stdout.write('x'.repeat(MAX_HISTORY_TEXT_LENGTH + 1))
  oversized.child.emit('close', 0)
  await assert.rejects(oversizedResult, /unsupported result/)
})

test('handles empty output, non-zero exit, timeout, cancellation, and spawn failure safely', async () => {
  const empty = createProvider()
  const emptyResult = empty.provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  empty.child.emit('close', 0)
  await assert.rejects(emptyResult, NoSpeechDetectedError)

  const failed = createProvider()
  const failedResult = failed.provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  failed.child.stderr.write('private upstream diagnostic')
  failed.child.emit('close', 1)
  await assert.rejects(failedResult, /failed to complete/)

  const timeoutChild = new FakeChild()
  const timeout = createProvider({}, timeoutChild, 1)
  await assert.rejects(timeout.provider.transcribe('/audio.wav'), /timed out/)
  assert.equal(timeoutChild.killed, true)

  const cancelled = createProvider()
  const controller = new AbortController()
  const cancelledResult = cancelled.provider.transcribe('/audio.wav', undefined, {
    signal: controller.signal
  })
  await waitForProcessListeners()
  controller.abort()
  await assert.rejects(cancelledResult, /cancelled/)
  assert.equal(cancelled.child.killed, true)
  assert.deepEqual(cancelled.child.signals, ['SIGTERM'])

  const spawnFailure = createProvider({
    spawn() {
      throw new Error('private path')
    }
  })
  await assert.rejects(spawnFailure.provider.transcribe('/audio.wav'), /could not be started/)
})

test('force-kills a local Whisper child that ignores cancellation SIGTERM', async () => {
  const child = new FakeChild('SIGKILL')
  const { provider } = createProvider({}, child, undefined, 1)
  const controller = new AbortController()
  const result = provider.transcribe('/audio.wav', undefined, { signal: controller.signal })
  await waitForProcessListeners()

  controller.abort()

  await assert.rejects(result, /cancelled/)
  assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL'])
})

test('the transcription deadline scales with the audio instead of a flat five minutes', () => {
  const FLOOR_MS = 5 * 60 * 1000
  const CEILING_MS = 20 * 60 * 1000
  // Short dictation keeps the previous floor rather than shrinking the allowance.
  assert.equal(getLocalTranscriptionTimeoutMs(0), FLOOR_MS)
  assert.equal(getLocalTranscriptionTimeoutMs(30), FLOOR_MS)
  // A recording at the product limit must get more than the old flat deadline,
  // which the slowest bundled model could exceed through no fault of its own.
  assert.ok(getLocalTranscriptionTimeoutMs(13 * 60) > FLOOR_MS)
  assert.ok(getLocalTranscriptionTimeoutMs(13 * 60) <= CEILING_MS)
  // A forged or corrupt header cannot produce an unbounded wait.
  assert.equal(getLocalTranscriptionTimeoutMs(10 ** 9), CEILING_MS)
  assert.equal(getLocalTranscriptionTimeoutMs(-50), FLOOR_MS)
})

test('the deadline is derived from the converted audio it is actually given', async () => {
  const probed: string[] = []
  const long = createProvider({
    size: async (path) => {
      probed.push(path)
      return 44 + 13 * 60 * 16000 * 2
    }
  })
  // A recording at the product limit must get more than the old flat five minutes.
  assert.equal(await long.provider.resolveTimeoutMs('/converted.wav'), 13 * 60 * 1200 + 60 * 1000)
  assert.deepEqual(probed, ['/converted.wav'], "the deadline must come from this run's audio")

  const short = createProvider({ size: async () => 44 + 5 * 16000 * 2 })
  assert.equal(await short.provider.resolveTimeoutMs('/converted.wav'), 5 * 60 * 1000)

  // An explicit injection still wins, which is what the timing tests below rely on.
  const injected = createProvider({}, new FakeChild(), 1234)
  assert.equal(await injected.provider.resolveTimeoutMs('/converted.wav'), 1234)
})

test('transcription reads the audio size, and an unreadable size cannot fail the run', async () => {
  const probed: string[] = []
  const sized = createProvider({
    size: async (path) => {
      probed.push(path)
      return 44 + 60 * 16000 * 2
    }
  })
  const sizedResult = sized.provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  sized.child.stdout.write('transcribed text')
  sized.child.emit('close', 0)
  assert.equal(await sizedResult, 'transcribed text')
  // Pins the wiring: a hard-coded deadline in transcribe() would leave this empty.
  assert.deepEqual(probed, ['/audio.wav'])

  const unreadable = createProvider({
    size: async () => {
      throw new Error('private path')
    }
  })
  const result = unreadable.provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  unreadable.child.stdout.write('recovered text')
  unreadable.child.emit('close', 0)
  assert.equal(await result, 'recovered text')
  assert.equal(await unreadable.provider.resolveTimeoutMs('/audio.wav'), 5 * 60 * 1000)
})

test('a timed-out run yields the transcript already produced instead of discarding it', async () => {
  const child = new FakeChild()
  const { provider } = createProvider({}, child, 1)
  const result = provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  child.stdout.write('[00:00:00.000 --> 00:00:04.000]   the first half of the dictation')
  await assert.rejects(result, (error: unknown) => {
    assert.ok(error instanceof PartialLocalTranscriptError)
    assert.equal(error.partialTranscript, 'the first half of the dictation')
    // The message stays the existing finite copy; no upstream text is carried.
    assert.match(error.message, /timed out/)
    return true
  })
  assert.equal(child.killed, true)
})

test('a timed-out run that produced nothing still fails as a plain timeout', async () => {
  const child = new FakeChild()
  const { provider } = createProvider({}, child, 1)
  const result = provider.transcribe('/audio.wav')
  await assert.rejects(result, (error: unknown) => {
    assert.ok(!(error instanceof PartialLocalTranscriptError))
    assert.match((error as Error).message, /timed out/)
    return true
  })
})

test('a cancelled run never returns partial text, however much was produced', async () => {
  const child = new FakeChild()
  const { provider } = createProvider({}, child)
  const controller = new AbortController()
  const result = provider.transcribe('/audio.wav', undefined, { signal: controller.signal })
  await waitForProcessListeners()
  child.stdout.write('text the user explicitly discarded')
  controller.abort()
  await assert.rejects(result, (error: unknown) => {
    assert.ok(
      !(error instanceof PartialLocalTranscriptError),
      'cancelled audio must never be handed back as a transcript'
    )
    assert.match((error as Error).message, /cancelled/)
    return true
  })
})

test('a partial timeout settles only after the child closes, keeping the force-kill alive', async () => {
  // 'SIGKILL' means the child ignores SIGTERM, so close arrives only after escalation.
  const child = new FakeChild('SIGKILL')
  const { provider } = createProvider({}, child, 1, 1)
  const result = provider.transcribe('/audio.wav')
  await waitForProcessListeners()
  child.stdout.write('partial before the kill')
  await assert.rejects(result, (error: unknown) => {
    assert.ok(error instanceof PartialLocalTranscriptError)
    assert.equal(error.partialTranscript, 'partial before the kill')
    return true
  })
  assert.deepEqual(child.signals, ['SIGTERM', 'SIGKILL'])
})
