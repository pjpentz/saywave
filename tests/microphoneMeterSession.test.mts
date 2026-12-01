import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MicrophoneMeterSession,
  microphoneLevelFromRms,
  nextMeterLevel,
  type MicrophoneAudioContextPort,
  type MicrophoneMeterRuntime,
  type MicrophoneMeterSnapshot,
  type MicrophoneStreamPort
} from '../src/renderer/views/GettingStarted/MicrophoneMeterSession.ts'

test('a voice onset rises smoothly and is clearly visible within 100 ms', () => {
  const firstFrame = nextMeterLevel(0, 1, 1000 / 60)
  assert.ok(firstFrame > 0 && firstFrame < 0.4, 'one transient must not jump to full height')
  const after100Ms = nextMeterLevel(firstFrame, 1, 100 - 1000 / 60)
  assert.ok(after100Ms > 0.8 && after100Ms < 1, 'speech must register promptly')
})

test('meter attack and release follow elapsed time across different frame rates', () => {
  for (const [initial, target] of [
    [0, 1],
    [1, 0]
  ]) {
    const advance = (frames: number): number => {
      let level = initial
      for (let frame = 0; frame < frames; frame += 1) {
        level = nextMeterLevel(level, target, 100 / frames)
      }
      return level
    }
    assert.ok(Math.abs(advance(6) - advance(12)) < 1e-10)
  }
})

test('silence and quantisation noise stay flat and speech settles fully after release', () => {
  assert.equal(microphoneLevelFromRms(0), 0)
  assert.equal(microphoneLevelFromRms(1 / 128), 0)
  assert.ok(microphoneLevelFromRms(0.1) > 0.3)
  let level = 1
  for (let frame = 0; frame < 120; frame += 1) {
    level = nextMeterLevel(level, 0, 1000 / 60)
  }
  assert.equal(level, 0)
})

const deferred = <T,>(): {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
} => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  return {
    promise: new Promise<T>((accept, decline) => {
      resolve = accept
      reject = decline
    }),
    resolve,
    reject
  }
}

const stream = (label?: string): MicrophoneStreamPort & { stops: number } => {
  const value = {
    stops: 0,
    getTracks: () => [{ label, stop: () => (value.stops += 1) }]
  }
  return value
}

const context = (): MicrophoneAudioContextPort & { closes: number } => {
  const value = {
    state: 'running',
    closes: 0,
    createMediaStreamSource: () => ({ connect: () => undefined }),
    createAnalyser: () => ({
      fftSize: 4,
      smoothingTimeConstant: 0,
      getByteTimeDomainData: (samples: Uint8Array) => samples.fill(128)
    }),
    close: async () => {
      value.closes += 1
      value.state = 'closed'
    }
  }
  return value
}

const createHarness = (
  requests: Array<Promise<MicrophoneStreamPort>>
): {
  subject: MicrophoneMeterSession
  snapshots: MicrophoneMeterSnapshot[]
  contexts: Array<MicrophoneAudioContextPort & { closes: number }>
} => {
  const snapshots: MicrophoneMeterSnapshot[] = []
  const contexts: Array<MicrophoneAudioContextPort & { closes: number }> = []
  const runtime: MicrophoneMeterRuntime = {
    getUserMedia: async () => await requests.shift()!,
    createAudioContext: () => {
      const value = context()
      contexts.push(value)
      return value
    },
    requestFrame: () => 1,
    cancelFrame: () => undefined
  }
  const subject = new MicrophoneMeterSession(runtime, (snapshot) => snapshots.push(snapshot))
  subject.setActive(true)
  return { subject, snapshots, contexts }
}

test('live samples ease into speech and return to a flat meter without keeping the mic open', async () => {
  const acquired = stream()
  const createdContext = context()
  let sample = 128
  let now = 0
  let frame: (() => void) | undefined
  const snapshots: MicrophoneMeterSnapshot[] = []
  createdContext.createAnalyser = () => ({
    fftSize: 4,
    smoothingTimeConstant: 0,
    getByteTimeDomainData: (samples) => samples.fill(sample)
  })
  const subject = new MicrophoneMeterSession(
    {
      getUserMedia: async () => acquired,
      createAudioContext: () => createdContext,
      requestFrame: (callback) => {
        frame = callback
        return 1
      },
      cancelFrame: () => {
        frame = undefined
      },
      now: () => now
    },
    (snapshot) => snapshots.push(snapshot)
  )
  const advance = (milliseconds: number): void => {
    now += milliseconds
    frame?.()
  }
  subject.setActive(true)
  await subject.start()
  assert.equal(snapshots.at(-1)?.level, 0)

  sample = 160
  advance(1000 / 60)
  assert.ok(snapshots.at(-1)!.level > 0 && snapshots.at(-1)!.level < 0.4)
  advance(100)
  assert.ok(snapshots.at(-1)!.level > 0.8)

  sample = 128
  for (let index = 0; index < 120; index += 1) advance(1000 / 60)
  assert.equal(snapshots.at(-1)?.level, 0)
  subject.setActive(false)
  assert.equal(acquired.stops, 1)
  assert.equal(createdContext.closes, 1)
  assert.equal(frame, undefined)
})

test('a stale success releases only its own stream and cannot reset a newer live session', async () => {
  const first = deferred<MicrophoneStreamPort>()
  const second = deferred<MicrophoneStreamPort>()
  const firstStream = stream()
  const secondStream = stream()
  const subject = createHarness([first.promise, second.promise])

  const firstStart = subject.subject.start()
  const secondStart = subject.subject.start()
  second.resolve(secondStream)
  await secondStart
  first.resolve(firstStream)
  await firstStart

  assert.equal(subject.snapshots.at(-1)?.state, 'live')
  assert.equal(firstStream.stops, 1)
  assert.equal(secondStream.stops, 0)
})

test('a live meter reports the opened track name and clears it when the session stops', async () => {
  const acquired = stream('  Studio Display Microphone  ')
  const subject = createHarness([Promise.resolve(acquired)])

  await subject.subject.start()
  assert.equal(subject.snapshots.at(-1)?.deviceName, 'Studio Display Microphone')

  subject.subject.stop()
  assert.equal(subject.snapshots.at(-1)?.deviceName, null)
})

test('a stale denial cannot stop or relabel a newer live session', async () => {
  const first = deferred<MicrophoneStreamPort>()
  const second = deferred<MicrophoneStreamPort>()
  const secondStream = stream()
  const subject = createHarness([first.promise, second.promise])

  const firstStart = subject.subject.start()
  const secondStart = subject.subject.start()
  second.resolve(secondStream)
  await secondStart
  first.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
  await firstStart

  assert.equal(subject.snapshots.at(-1)?.state, 'live')
  assert.equal(secondStream.stops, 0)
})

test('audio graph setup failure always releases the newly acquired stream', async () => {
  const acquired = stream()
  const snapshots: MicrophoneMeterSnapshot[] = []
  const subject = new MicrophoneMeterSession(
    {
      getUserMedia: async () => acquired,
      createAudioContext: () => {
        throw new Error('setup failed')
      },
      requestFrame: () => 1,
      cancelFrame: () => undefined
    },
    (snapshot) => snapshots.push(snapshot)
  )
  subject.setActive(true)

  await subject.start()

  assert.equal(acquired.stops, 1)
  assert.equal(snapshots.at(-1)?.state, 'unavailable')
})

test('leaving the screen invalidates a pending request and releases its late stream', async () => {
  const pending = deferred<MicrophoneStreamPort>()
  const acquired = stream()
  const subject = createHarness([pending.promise])
  const start = subject.subject.start()

  subject.subject.setActive(false)
  pending.resolve(acquired)
  await start

  assert.equal(acquired.stops, 1)
  assert.equal(subject.snapshots.at(-1)?.state, 'idle')
})

test('leaving an already-live session stops its track and closes its audio context', async () => {
  const acquired = stream()
  const subject = createHarness([Promise.resolve(acquired)])

  await subject.subject.start()
  subject.subject.setActive(false)
  await Promise.resolve()

  assert.equal(acquired.stops, 1)
  assert.equal(subject.contexts[0]?.closes, 1)
  assert.equal(subject.snapshots.at(-1)?.state, 'idle')
})

test('failure after audio-context creation closes the context and releases the stream', async () => {
  const acquired = stream()
  const createdContext = context()
  createdContext.createMediaStreamSource = () => {
    throw new Error('source setup failed')
  }
  const snapshots: MicrophoneMeterSnapshot[] = []
  const subject = new MicrophoneMeterSession(
    {
      getUserMedia: async () => acquired,
      createAudioContext: () => createdContext,
      requestFrame: () => 1,
      cancelFrame: () => undefined
    },
    (snapshot) => snapshots.push(snapshot)
  )
  subject.setActive(true)

  await subject.start()
  await Promise.resolve()

  assert.equal(acquired.stops, 1)
  assert.equal(createdContext.closes, 1)
  assert.equal(snapshots.at(-1)?.state, 'unavailable')
})
