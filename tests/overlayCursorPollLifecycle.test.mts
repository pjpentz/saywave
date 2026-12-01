import assert from 'node:assert/strict'
import test from 'node:test'

import {
  OVERLAY_CURSOR_POLL_INTERVAL_MS,
  OVERLAY_WATCHDOG_INTERVAL_MS,
  OverlayCursorPollLifecycle,
  type OverlayCursorPollTimerPort
} from '../src/main/services/OverlayCursorPollLifecycle.ts'

const createTimerPort = (): {
  port: OverlayCursorPollTimerPort
  readonly activeTimers: number
  readonly intervals: number[]
  readonly cleared: number[]
} => {
  const active = new Map<number, () => void>()
  const intervals: number[] = []
  const cleared: number[] = []
  let nextId = 1
  return {
    port: {
      setInterval(callback, milliseconds) {
        intervals.push(milliseconds)
        const id = nextId++
        active.set(id, callback)
        return id as ReturnType<typeof setInterval>
      },
      clearInterval(timer) {
        const id = timer as unknown as number
        cleared.push(id)
        active.delete(id)
      }
    },
    get activeTimers() {
      return active.size
    },
    intervals,
    cleared
  }
}

test('hidden overlays create neither interval and both timer lifecycles are idempotent', () => {
  const timers = createTimerPort()
  let cursorPollCount = 0
  let watchdogPollCount = 0
  const cursorPoll = new OverlayCursorPollLifecycle(() => (cursorPollCount += 1), timers.port)
  const watchdog = new OverlayCursorPollLifecycle(
    () => (watchdogPollCount += 1),
    timers.port,
    OVERLAY_WATCHDOG_INTERVAL_MS
  )

  cursorPoll.startWhenVisible(false)
  watchdog.startWhenVisible(false)
  assert.equal(cursorPoll.isArmed, false)
  assert.equal(watchdog.isArmed, false)
  assert.equal(timers.activeTimers, 0)

  cursorPoll.startWhenVisible(true)
  cursorPoll.startWhenVisible(true)
  watchdog.startWhenVisible(true)
  watchdog.startWhenVisible(true)
  assert.equal(cursorPoll.isArmed, true)
  assert.equal(watchdog.isArmed, true)
  assert.equal(timers.activeTimers, 2)
  assert.deepEqual(timers.intervals, [
    OVERLAY_CURSOR_POLL_INTERVAL_MS,
    OVERLAY_WATCHDOG_INTERVAL_MS
  ])

  cursorPoll.stop()
  cursorPoll.stop()
  watchdog.dispose()
  watchdog.dispose()
  assert.equal(cursorPoll.isArmed, false)
  assert.equal(watchdog.isArmed, false)
  assert.equal(timers.activeTimers, 0)
  assert.deepEqual(timers.cleared, [1, 2])
  assert.equal(cursorPollCount, 0)
  assert.equal(watchdogPollCount, 0)
})

test('visible cursor polling hit-tests synchronously before arming its interval', () => {
  const timers = createTimerPort()
  let cursorPollCount = 0
  const cursorPoll = new OverlayCursorPollLifecycle(() => (cursorPollCount += 1), timers.port)

  cursorPoll.startWhenVisible(false, true)
  assert.equal(cursorPollCount, 0)
  assert.equal(cursorPoll.isArmed, false)
  assert.equal(timers.activeTimers, 0)

  cursorPoll.startWhenVisible(true, true)
  assert.equal(cursorPollCount, 1)
  assert.equal(cursorPoll.isArmed, true)
  assert.equal(timers.activeTimers, 1)
  assert.deepEqual(timers.intervals, [OVERLAY_CURSOR_POLL_INTERVAL_MS])

  cursorPoll.startWhenVisible(true, true)
  assert.equal(cursorPollCount, 1)
  assert.equal(timers.activeTimers, 1)
})
