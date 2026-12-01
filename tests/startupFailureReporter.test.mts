import assert from 'node:assert/strict'
import test from 'node:test'

import {
  STARTUP_FAILURE_MESSAGE,
  STARTUP_FAILURE_TITLE,
  StartupFailureReporter
} from '../src/main/services/StartupFailureReporter.ts'

test('startup failure shows fixed finite copy before exiting without exposing the cause', () => {
  const rawFailure = new Error('/private/user/profile/settings.json\nsecret upstream failure')
  const events: string[] = []
  const reporter = new StartupFailureReporter({
    showErrorBox(title, message) {
      events.push(`dialog:${title}:${message}`)
    },
    exit(code) {
      events.push(`exit:${code}`)
    }
  })

  reporter.report()

  assert.deepEqual(events, [`dialog:${STARTUP_FAILURE_TITLE}:${STARTUP_FAILURE_MESSAGE}`, 'exit:1'])
  assert.equal(STARTUP_FAILURE_TITLE, "Saywave couldn't start")
  assert.equal(
    STARTUP_FAILURE_MESSAGE,
    'An unexpected problem stopped Saywave from opening. Quit and reopen the app. If the problem continues, reinstall it.'
  )
  assert.equal(events.join('\n').includes(rawFailure.message), false)
  assert.equal(STARTUP_FAILURE_TITLE.length < 80, true)
  assert.equal(STARTUP_FAILURE_MESSAGE.length < 240, true)
})

test('startup failure exits once and does not throw when the native dialog fails', () => {
  let exits = 0
  const reporter = new StartupFailureReporter({
    showErrorBox() {
      throw new Error('/private/user/path from a broken dialog')
    },
    exit(code) {
      assert.equal(code, 1)
      exits += 1
    }
  })

  assert.doesNotThrow(() => reporter.report())
  assert.equal(exits, 1)
})

test('startup failure reporting also contains a throwing exit port', () => {
  let dialogCalls = 0
  const reporter = new StartupFailureReporter({
    showErrorBox() {
      dialogCalls += 1
    },
    exit() {
      throw new Error('exit failed')
    }
  })

  assert.doesNotThrow(() => reporter.report())
  assert.equal(dialogCalls, 1)
})
