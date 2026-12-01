import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeMicrophoneCapturePort,
  type MicrophoneCaptureModule
} from '../src/main/features/transcription/capture/NativeMicrophoneCapturePort.ts'

type UnitCallback = (status: number, sampleRate: number) => void

/**
 * Mirrors the native surface: prepare and start complete later, stop is
 * synchronous, and delivery always looks up the latest callbacks while carrying
 * the generation of the start that produced the message.
 */
class FakeCaptureModule implements MicrophoneCaptureModule {
  public calls: string[] = []
  public defaultInputName: string | null = 'MacBook Pro Microphone'
  public stopStatus = 0
  public postDrainedOnStop = true
  public generation = 0
  private latestOnAudio: ((pcm: Buffer, generation: number) => void) | null = null
  private latestOnEvent: ((event: string, generation: number) => void) | null = null
  private pending: UnitCallback | null = null

  public getDefaultInputName(): string | null {
    this.calls.push('get-default-input-name')
    return this.defaultInputName
  }

  public prepare(callback: UnitCallback): void {
    this.calls.push('prepare')
    this.pending = callback
  }

  public start(
    onAudio: (pcm: Buffer, generation: number) => void,
    onEvent: (event: string, generation: number) => void,
    callback: UnitCallback
  ): number {
    this.calls.push('start')
    this.latestOnAudio = onAudio
    this.latestOnEvent = onEvent
    this.pending = callback
    this.generation += 1
    return this.generation
  }

  public stop(): number {
    this.calls.push('stop')
    const generation = this.generation
    if (this.postDrainedOnStop) setImmediate(() => this.deliverEvent('drained', generation))
    return this.stopStatus
  }

  public deliverAudio(pcm: Buffer, generation = this.generation): void {
    this.latestOnAudio?.(pcm, generation)
  }

  public deliverEvent(event: string, generation = this.generation): void {
    this.latestOnEvent?.(event, generation)
  }

  public dispose(): void {
    this.calls.push('dispose')
  }

  public complete(status = 0, sampleRate = 16000): void {
    const callback = this.pending
    this.pending = null
    callback?.(status, sampleRate)
  }

  public get hasPendingWork(): boolean {
    return this.pending !== null
  }
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) await new Promise((resolve) => setImmediate(resolve))
}

const handlers = (): {
  events: string[]
  onAudio(pcm: Buffer): void
  onInputLoss(): void
  onDefaultInputChanged(): void
} => {
  const events: string[] = []
  return {
    events,
    onAudio: (pcm) => events.push(`audio:${pcm.length}`),
    onInputLoss: () => events.push('loss'),
    onDefaultInputChanged: () => events.push('default-changed')
  }
}

test('the passive default-input read returns a normalized display name without preparing capture', () => {
  const module = new FakeCaptureModule()
  module.defaultInputName = '  Studio Display Microphone  '
  const port = new NativeMicrophoneCapturePort({ loadModule: () => module })

  assert.equal(port.getDefaultMicrophoneName(), 'Studio Display Microphone')
  assert.deepEqual(module.calls, ['get-default-input-name'])
})

test('an older helper without the optional name export remains usable', () => {
  const module = new FakeCaptureModule()
  module.getDefaultInputName = undefined as never
  const port = new NativeMicrophoneCapturePort({ loadModule: () => module })

  assert.equal(port.getDefaultMicrophoneName(), null)
  assert.deepEqual(module.calls, [])
})

test('a start issued during the launch warm-up waits for it instead of racing the unit', async () => {
  const module = new FakeCaptureModule()
  const port = new NativeMicrophoneCapturePort({ loadModule: () => module })
  const preparing = port.prepare()
  const starting = port.start(handlers())
  await settle()
  assert.deepEqual(
    module.calls,
    ['prepare'],
    'start must not reach the unit while prepare is pending'
  )

  module.complete()
  await preparing
  await settle()
  assert.deepEqual(module.calls, ['prepare', 'start'])
  module.complete(0, 16000)
  assert.deepEqual(await starting, { sampleRate: 16000 })
})

test('disposal during a pending start waits for it, then releases the unit and ignores late events', async () => {
  const module = new FakeCaptureModule()
  const port = new NativeMicrophoneCapturePort({ loadModule: () => module })
  const listener = handlers()
  const starting = port.start(listener)
  await settle()
  port.dispose()
  await settle()
  assert.deepEqual(
    module.calls,
    ['start'],
    'the unit must not be released under an in-flight start'
  )

  module.complete()
  await starting
  await settle()
  assert.deepEqual(module.calls, ['start', 'dispose'])
  module.deliverEvent('input-lost')
  module.deliverAudio(Buffer.alloc(4))
  assert.deepEqual(listener.events, [])
  await assert.rejects(port.prepare(), /released/)
  await assert.rejects(port.start(handlers()), /released/)
})

test('a stop the unit refuses rejects after draining rather than reporting a released device', async () => {
  const module = new FakeCaptureModule()
  const port = new NativeMicrophoneCapturePort({ loadModule: () => module })
  const starting = port.start(handlers())
  await settle()
  module.complete()
  await starting
  module.stopStatus = -50
  await assert.rejects(port.stop(), /could not stop \(-50\)/)
  assert.deepEqual(module.calls, ['start', 'stop'])
})

test('a unit that never reports drained fails the stop instead of hanging the session', async () => {
  const module = new FakeCaptureModule()
  module.postDrainedOnStop = false
  const timers: Array<() => void> = []
  const port = new NativeMicrophoneCapturePort({
    loadModule: () => module,
    setTimeout: (callback) => {
      timers.push(callback)
      return timers.length
    },
    clearTimeout: () => undefined,
    drainTimeoutMs: 50
  })
  const starting = port.start(handlers())
  await settle()
  module.complete()
  await starting
  const stopping = port.stop()
  await settle()
  assert.equal(timers.length, 1)
  timers[0]!()
  await assert.rejects(stopping, /did not drain/)
})

test('audio and the drain marker from a timed-out take never reach or release the next take', async () => {
  const module = new FakeCaptureModule()
  module.postDrainedOnStop = false
  const timers: Array<() => void> = []
  const port = new NativeMicrophoneCapturePort({
    loadModule: () => module,
    setTimeout: (callback) => {
      timers.push(callback)
      return timers.length
    },
    clearTimeout: () => undefined,
    drainTimeoutMs: 50
  })
  const first = handlers()
  const startingFirst = port.start(first)
  await settle()
  module.complete()
  await startingFirst
  const firstGeneration = module.generation
  const stoppingFirst = port.stop()
  await settle()
  timers[0]!()
  await assert.rejects(stoppingFirst, /did not drain/)

  // Retry: the next take starts while the first take's messages are still queued natively.
  const second = handlers()
  const startingSecond = port.start(second)
  await settle()
  module.complete()
  await startingSecond
  module.deliverAudio(Buffer.alloc(8), firstGeneration)
  module.deliverEvent('input-lost', firstGeneration)
  assert.deepEqual(second.events, [], 'the first take must not contaminate the second')
  assert.deepEqual(first.events, [], 'the abandoned take receives nothing either')

  const stoppingSecond = port.stop()
  await settle()
  module.deliverEvent('drained', firstGeneration)
  let released = false
  void stoppingSecond.then(() => {
    released = true
  })
  await settle()
  assert.equal(released, false, 'a stale drain marker must not release the next take')

  module.deliverAudio(Buffer.alloc(6))
  module.deliverEvent('drained')
  await stoppingSecond
  assert.deepEqual(second.events, ['audio:6'])
  assert.deepEqual(module.calls, ['start', 'stop', 'start', 'stop'])
})
