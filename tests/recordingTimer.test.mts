import assert from 'node:assert/strict'
import test from 'node:test'

import {
  startRecordingTimer,
  type RecordingTimerPort
} from '../src/renderer/components/functional/visualizer/recordingTimerTicker.ts'

const createTimerPort = (
  initialNow: number
): {
  port: RecordingTimerPort
  setNow(value: number): void
  fire(): void
  readonly activeTimers: number
  readonly clearedTimers: number
} => {
  let now = initialNow
  let nextId = 1
  let clearedTimers = 0
  const timers = new Map<number, () => void>()
  return {
    port: {
      now: () => now,
      setInterval(callback) {
        const id = nextId++
        timers.set(id, callback)
        return id as ReturnType<typeof setInterval>
      },
      clearInterval(timer) {
        if (timers.delete(timer as unknown as number)) clearedTimers += 1
      }
    },
    setNow(value) {
      now = value
    },
    fire() {
      for (const callback of timers.values()) callback()
    },
    get activeTimers() {
      return timers.size
    },
    get clearedTimers() {
      return clearedTimers
    }
  }
}

test('freezing clears the armed timer and preserves the last displayed value', () => {
  const timers = createTimerPort(1_000)
  let seconds = -1
  const stop = startRecordingTimer({
    frozen: false,
    startedAt: 1_000,
    onSeconds: (value) => (seconds = value),
    port: timers.port
  })
  timers.setNow(4_200)
  timers.fire()
  assert.equal(seconds, 3)
  assert.equal(timers.activeTimers, 1)

  stop()
  startRecordingTimer({
    frozen: true,
    startedAt: 1_000,
    onSeconds: (value) => (seconds = value),
    port: timers.port
  })
  timers.setNow(9_000)
  timers.fire()
  assert.equal(seconds, 3)
  assert.equal(timers.activeTimers, 0)
  assert.equal(timers.clearedTimers, 1)
})

test('a new active session resets and arms a fresh timer', () => {
  const timers = createTimerPort(20_000)
  const readings: number[] = []
  const stop = startRecordingTimer({
    frozen: false,
    startedAt: 20_000,
    onSeconds: (value) => readings.push(value),
    port: timers.port
  })
  assert.deepEqual(readings, [0, 0])
  assert.equal(timers.activeTimers, 1)
  stop()
})
