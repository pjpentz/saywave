import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createRecordingLimitWatcher,
  RECORDING_LIMIT_TICK_MS,
  type RecordingLimitWatcherPorts
} from '../src/renderer/hooks/recordingLimitWatcher.ts'
import {
  RECORDING_LIMIT_SECONDS,
  RECORDING_WARNING_SECONDS,
  type RecordingLimitStage
} from '../src/common/recordingLimits.ts'

const STARTED_AT = 1_000_000

interface FakeClock extends RecordingLimitWatcherPorts {
  advanceTo(seconds: number): void
  tick(): void
  readonly activeTimers: number
  readonly requestedIntervals: number[]
}

const createFakeClock = (): FakeClock => {
  let current = STARTED_AT
  const timers = new Map<number, () => void>()
  let nextId = 1
  const requestedIntervals: number[] = []
  return {
    now: () => current,
    setInterval: (handler, ms) => {
      requestedIntervals.push(ms)
      const id = nextId++
      timers.set(id, handler)
      return id
    },
    clearInterval: (id) => {
      timers.delete(id)
    },
    advanceTo(seconds) {
      current = STARTED_AT + seconds * 1000
    },
    tick() {
      for (const handler of [...timers.values()]) handler()
    },
    get activeTimers() {
      return timers.size
    },
    requestedIntervals
  }
}

const createWatcher = (
  clock: FakeClock
): { stages: RecordingLimitStage[]; reachedCount: number; dispose: () => void } => {
  const stages: RecordingLimitStage[] = []
  const record = { reachedCount: 0 }
  const watcher = createRecordingLimitWatcher(
    STARTED_AT,
    {
      onStage: (stage) => stages.push(stage),
      onLimitReached: () => (record.reachedCount += 1)
    },
    clock
  )
  return {
    stages,
    get reachedCount() {
      return record.reachedCount
    },
    dispose: watcher.dispose
  }
}

test('the watcher reports normal and does not stop the recording before the warning', () => {
  const clock = createFakeClock()
  const watcher = createWatcher(clock)
  assert.deepEqual(watcher.stages, ['normal'], 'it evaluates once immediately on arming')
  assert.deepEqual(clock.requestedIntervals, [RECORDING_LIMIT_TICK_MS])

  clock.advanceTo(RECORDING_WARNING_SECONDS - 1)
  clock.tick()
  assert.equal(watcher.stages.at(-1), 'normal')
  assert.equal(watcher.reachedCount, 0)
  watcher.dispose()
})

test('the warning appears at its threshold without stopping the recording', () => {
  const clock = createFakeClock()
  const watcher = createWatcher(clock)
  clock.advanceTo(RECORDING_WARNING_SECONDS)
  clock.tick()
  assert.equal(watcher.stages.at(-1), 'warning')
  assert.equal(watcher.reachedCount, 0, 'the warning must never stop the recording')

  clock.advanceTo(RECORDING_LIMIT_SECONDS - 1)
  clock.tick()
  assert.equal(watcher.stages.at(-1), 'warning')
  assert.equal(watcher.reachedCount, 0)
  watcher.dispose()
})

test('the recording stops exactly once at the limit, however many ticks follow', () => {
  const clock = createFakeClock()
  const watcher = createWatcher(clock)
  clock.advanceTo(RECORDING_LIMIT_SECONDS)
  clock.tick()
  assert.equal(watcher.stages.at(-1), 'reached')
  assert.equal(watcher.reachedCount, 1)
  // The interval is cleared as it fires, so a queued tick cannot issue a second stop.
  assert.equal(clock.activeTimers, 0)

  clock.tick()
  clock.advanceTo(RECORDING_LIMIT_SECONDS + 300)
  clock.tick()
  assert.equal(watcher.reachedCount, 1, 'a second self-stop would race the user and main')
  watcher.dispose()
})

test('a renderer suspended across the limit stops on its next tick rather than drifting', () => {
  const clock = createFakeClock()
  const watcher = createWatcher(clock)
  // No ticks at all while the machine sleeps, then one tick well past the limit.
  clock.advanceTo(RECORDING_LIMIT_SECONDS + 45 * 60)
  clock.tick()
  assert.equal(watcher.reachedCount, 1)
  assert.equal(watcher.stages.at(-1), 'reached')
  watcher.dispose()
})

test('disposing releases the timer, so a watcher cannot outlive its recording', () => {
  const clock = createFakeClock()
  const watcher = createWatcher(clock)
  assert.equal(clock.activeTimers, 1)
  watcher.dispose()
  assert.equal(clock.activeTimers, 0)

  // Even if a stale handler were somehow invoked, it must not stop a later recording.
  clock.advanceTo(RECORDING_LIMIT_SECONDS)
  clock.tick()
  assert.equal(watcher.reachedCount, 0)
  watcher.dispose()
  assert.equal(clock.activeTimers, 0, 'disposing twice is safe')
})

test('a limit already passed when the watcher arms stops immediately', () => {
  const clock = createFakeClock()
  clock.advanceTo(RECORDING_LIMIT_SECONDS + 1)
  const watcher = createWatcher(clock)
  assert.equal(watcher.reachedCount, 1)
  assert.equal(clock.activeTimers, 0)
  watcher.dispose()
})
