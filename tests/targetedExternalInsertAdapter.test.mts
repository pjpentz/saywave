import assert from 'node:assert/strict'
import test from 'node:test'

import type { InsertNudgeState } from '../src/common/types/insertNudge.ts'
import {
  ClipboardExternalInsertAdapter,
  type ExternalInsertAdapter,
  type ExternalInsertRequest
} from '../src/main/features/transcription/ExternalInsertAdapter.ts'
import {
  TARGETED_INSERT_TIMING,
  TargetedExternalInsertAdapter,
  type BackgroundInsertResult,
  type CapturedInsertTarget,
  type InsertTargetPort,
  type TargetedInsertClock
} from '../src/main/features/transcription/TargetedExternalInsertAdapter.ts'

const OWN_PID = 10
const NOTES_PID = 200
const BROWSER_PID = 300

interface Harness {
  adapter: TargetedExternalInsertAdapter
  pasted: ExternalInsertRequest[]
  clipboard: string[]
  nudges: Array<InsertNudgeState | 'hidden'>
  released: number[]
  activated: number[]
  backgroundWrites: Array<{ elementId: number; text: string }>
  state: {
    frontmost: number | null
    /** Whether the captured control has focus; null when the app cannot say. */
    focused: boolean | null
    /** Whether asking the app to put its cursor back into the captured control works. */
    refocusWorks: boolean
    /** Runs on every focus query with its 1-based count, to model what happens during the lookup. */
    onFocusQuery: ((count: number) => void) | null
    /** Frontmost answers consumed before falling back to `frontmost`. */
    frontmostQueue: number[]
    target: CapturedInsertTarget | null
    backgroundResult: BackgroundInsertResult
    running: boolean
    activation: boolean
    now: number
    /** Extra time the next sleep takes, as when the computer sleeps mid-wait. */
    nextSleepOverrun: number
  }
  /** Runs every scheduled callback that is due, then lets async continuations settle. */
  advance(milliseconds: number): Promise<void>
}

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setImmediate(resolve))
}

const createHarness = (): Harness => {
  const pasted: ExternalInsertRequest[] = []
  const clipboard: string[] = []
  const nudges: Array<InsertNudgeState | 'hidden'> = []
  const released: number[] = []
  const activated: number[] = []
  const backgroundWrites: Array<{ elementId: number; text: string }> = []
  const state: Harness['state'] = {
    frontmost: NOTES_PID,
    frontmostQueue: [],
    focused: null,
    onFocusQuery: null,
    refocusWorks: true,
    target: { processId: NOTES_PID, appName: 'Notes', elementId: 7, writable: true },
    backgroundResult: 'unchanged',
    running: true,
    activation: true,
    now: 1_000,
    nextSleepOverrun: 0
  }
  let scheduled: Array<{ at: number; callback: () => void; cancelled: boolean }> = []
  let focusQueries = 0

  const clock: TargetedInsertClock = {
    now: () => state.now,
    sleep: async (milliseconds) => {
      state.now += milliseconds + state.nextSleepOverrun
      state.nextSleepOverrun = 0
    },
    schedule: (callback, milliseconds) => {
      const task = { at: state.now + milliseconds, callback, cancelled: false }
      scheduled.push(task)
      return () => {
        task.cancelled = true
      }
    }
  }
  const port: InsertTargetPort = {
    captureFocusedTarget: () => (state.target ? { ...state.target } : null),
    getFrontmostProcessId: () => state.frontmostQueue.shift() ?? state.frontmost,
    focusElement: () => {
      if (state.refocusWorks) state.focused = true
      return state.refocusWorks
    },
    isElementFocused: () => {
      focusQueries += 1
      state.onFocusQuery?.(focusQueries)
      return state.focused
    },
    insertIntoElement: (elementId, text) => {
      backgroundWrites.push({ elementId, text })
      return state.backgroundResult
    },
    releaseElement: (elementId) => void released.push(elementId),
    activateProcess: (processId) => {
      activated.push(processId)
      return state.activation
    },
    isProcessRunning: () => state.running
  }
  const inner: ExternalInsertAdapter = {
    insert: async (request) => {
      if (request.canDispatch && !request.canDispatch()) return 'withheld'
      pasted.push(request)
      return 'inserted'
    }
  }
  const adapter = new TargetedExternalInsertAdapter(
    inner,
    port,
    { show: (next) => void nudges.push(next), hide: () => void nudges.push('hidden') },
    { writeText: (text) => void clipboard.push(text) },
    OWN_PID,
    clock
  )

  return {
    adapter,
    pasted,
    clipboard,
    nudges,
    released,
    activated,
    backgroundWrites,
    state,
    advance: async (milliseconds) => {
      const until = state.now + milliseconds
      for (;;) {
        const due = scheduled
          .filter((task) => !task.cancelled && task.at <= until)
          .sort((left, right) => left.at - right.at)[0]
        if (!due) break
        scheduled = scheduled.filter((task) => task !== due)
        state.now = Math.max(state.now, due.at)
        due.callback()
        await settle()
      }
      state.now = Math.max(state.now, until)
    }
  }
}

const request = (sessionId: string, text = 'hello world'): ExternalInsertRequest => ({
  sessionId,
  text,
  notBefore: 0
})

test('staying in the dictated app pastes in place with no nudge', async () => {
  const harness = createHarness()
  harness.adapter.captureTarget('s1')
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 1)
  assert.deepEqual(harness.nudges, [])
  assert.deepEqual(harness.backgroundWrites, [])
  assert.deepEqual(harness.released, [7])
})

test('without a captured target, or when Saywave itself was focused, insert behaves as before', async () => {
  const unknown = createHarness()
  unknown.state.target = null
  unknown.adapter.captureTarget('s1')
  unknown.state.frontmost = BROWSER_PID
  await unknown.adapter.insert(request('s1'))
  assert.equal(unknown.pasted.length, 1)
  assert.deepEqual(unknown.nudges, [])

  const own = createHarness()
  own.state.target = { processId: OWN_PID, appName: 'Saywave', elementId: 9, writable: true }
  own.adapter.captureTarget('s1')
  own.state.frontmost = BROWSER_PID
  await own.adapter.insert(request('s1'))
  assert.equal(own.pasted.length, 1)
  assert.deepEqual(own.released, [9])
})

test('a stale capture from another session never redirects this insert', async () => {
  const harness = createHarness()
  harness.adapter.captureTarget('old')
  harness.state.frontmost = BROWSER_PID
  await harness.adapter.insert(request('new'))

  assert.equal(harness.pasted.length, 1)
  assert.deepEqual(harness.backgroundWrites, [])
  assert.deepEqual(harness.released, [7])
})

test('after moving away, a verified background write lands in the original field without pasting', async () => {
  const harness = createHarness()
  harness.state.backgroundResult = 'inserted'
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  await harness.adapter.insert(request('s1'))

  assert.deepEqual(harness.backgroundWrites, [{ elementId: 7, text: 'hello world' }])
  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, [])
  assert.deepEqual(harness.nudges, [{ kind: 'inserted', appName: 'Notes' }])
  await harness.advance(TARGETED_INSERT_TIMING.insertedNudgeMilliseconds)
  assert.equal(harness.nudges.at(-1), 'hidden')
})

test('an unexpected background result copies instead of pasting a second time', async () => {
  const harness = createHarness()
  harness.state.backgroundResult = 'uncertain'
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, ['hello world'])
  assert.deepEqual(harness.nudges, [{ kind: 'copied' }])
})

test('when the field cannot take a background write, the text waits and pastes on return', async () => {
  const harness = createHarness()
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.nudges, [{ kind: 'waiting', appName: 'ChatGPT', returnTo: 'app' }])

  // Still elsewhere: nothing is pasted into the wrong app.
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 5)
  assert.equal(harness.pasted.length, 0)

  harness.state.frontmost = BROWSER_PID
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  assert.equal(harness.pasted.length, 1)
  assert.equal(harness.pasted[0].text, 'hello world')
  assert.deepEqual(harness.nudges.at(-1), { kind: 'inserted', appName: 'ChatGPT' })
  assert.deepEqual(harness.clipboard, [])
})

test('passing through the target app without staying does not paste', async () => {
  const harness = createHarness()
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1'))

  // The poll sees the return, but the person has left again once the settle delay ends.
  harness.state.frontmostQueue = [BROWSER_PID, NOTES_PID]
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.nudges.at(-1), { kind: 'waiting', appName: 'ChatGPT', returnTo: 'app' })
})

test('a waiting dictation moves to the clipboard after the timeout and never pastes later', async () => {
  const harness = createHarness()
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1'))

  await harness.advance(TARGETED_INSERT_TIMING.pendingTimeoutMilliseconds + 1_000)
  assert.deepEqual(harness.clipboard, ['hello world'])
  assert.deepEqual(
    harness.nudges.at(-1) === 'hidden' ? harness.nudges.at(-2) : harness.nudges.at(-1),
    {
      kind: 'copied'
    }
  )

  harness.state.frontmost = BROWSER_PID
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)
  assert.equal(harness.pasted.length, 0)
})

test('if the target app quits while text waits, the text is copied', async () => {
  const harness = createHarness()
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1'))

  harness.state.running = false
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  assert.deepEqual(harness.clipboard, ['hello world'])
  assert.equal(harness.pasted.length, 0)
})

test('Insert brings the app forward, and Copy leaves the text on the clipboard', async () => {
  const insertNow = createHarness()
  insertNow.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  insertNow.adapter.captureTarget('s1')
  insertNow.state.frontmost = NOTES_PID
  await insertNow.adapter.insert(request('s1'))
  insertNow.adapter.insertNow()
  assert.deepEqual(insertNow.activated, [BROWSER_PID])
  insertNow.state.frontmost = BROWSER_PID
  await insertNow.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  assert.equal(insertNow.pasted.length, 1)

  const refused = createHarness()
  refused.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  refused.state.activation = false
  refused.adapter.captureTarget('s1')
  refused.state.frontmost = NOTES_PID
  await refused.adapter.insert(request('s1'))
  refused.adapter.insertNow()
  assert.deepEqual(refused.clipboard, ['hello world'])

  const dismissed = createHarness()
  dismissed.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  dismissed.adapter.captureTarget('s1')
  dismissed.state.frontmost = NOTES_PID
  await dismissed.adapter.insert(request('s1'))
  dismissed.adapter.copyInstead()
  assert.deepEqual(dismissed.clipboard, ['hello world'])
  dismissed.state.frontmost = BROWSER_PID
  await dismissed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)
  assert.equal(dismissed.pasted.length, 0)
})

test('a new dictation moves the waiting one to the clipboard before inserting', async () => {
  const harness = createHarness()
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1', 'first'))

  harness.state.target = {
    processId: NOTES_PID,
    appName: 'Notes',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s2')
  await harness.adapter.insert(request('s2', 'second'))

  assert.deepEqual(harness.clipboard, ['first'])
  assert.deepEqual(
    harness.pasted.map((entry) => entry.text),
    ['second']
  )
  harness.state.frontmost = BROWSER_PID
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)
  assert.equal(harness.pasted.length, 1)
})

test('quitting while text waits leaves it on the clipboard', async () => {
  const harness = createHarness()
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1'))
  harness.adapter.dispose()

  assert.deepEqual(harness.clipboard, ['hello world'])
  assert.equal(harness.nudges.at(-1), 'hidden')
})

const waitForChatGpt = async (harness: Harness, text = 'hello world'): Promise<void> => {
  harness.state.target = {
    processId: BROWSER_PID,
    appName: 'ChatGPT',
    elementId: null,
    writable: false
  }
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = NOTES_PID
  await harness.adapter.insert(request('s1', text))
}

test('switching apps during the final paste preparation never pastes into the new app', async () => {
  const state = { frontmost: NOTES_PID as number }
  const keystrokes: string[] = []
  const clipboardWrites: string[] = []
  const nudges: Array<InsertNudgeState | 'hidden'> = []
  // The real clipboard adapter, with the person switching to the browser while the keyboard
  // automation loads.
  const inner = new ClipboardExternalInsertAdapter<string>(
    {
      capture: () => 'previous',
      writeText: (text) => void clipboardWrites.push(text),
      readText: () => clipboardWrites.at(-1) ?? '',
      restore: (snapshot) => void clipboardWrites.push(snapshot)
    },
    {
      prepare: async () => {
        state.frontmost = BROWSER_PID
      },
      paste: () => void keystrokes.push('paste')
    },
    { now: () => 0, sleep: async () => undefined, schedule: () => undefined },
    'darwin'
  )
  let now = 0
  const adapter = new TargetedExternalInsertAdapter(
    inner,
    {
      captureFocusedTarget: () => ({
        processId: NOTES_PID,
        appName: 'Notes',
        elementId: null,
        writable: false
      }),
      getFrontmostProcessId: () => state.frontmost,
      isElementFocused: () => null,
      insertIntoElement: () => 'unavailable',
      releaseElement: () => undefined,
      activateProcess: () => true,
      isProcessRunning: () => true
    },
    { show: (next) => void nudges.push(next), hide: () => void nudges.push('hidden') },
    { writeText: () => undefined },
    OWN_PID,
    { now: () => now, sleep: async (ms) => void (now += ms), schedule: () => () => undefined }
  )

  adapter.captureTarget('s1')
  await adapter.insert(request('s1'))

  assert.deepEqual(keystrokes, [])
  // The person's clipboard is put back right away, and the text waits for Notes instead.
  assert.equal(clipboardWrites.at(-1), 'previous')
  assert.deepEqual(nudges, [{ kind: 'waiting', appName: 'Notes', returnTo: 'app' }])
})

test('a newer dictation that goes to Review stops the older one from inserting later', async () => {
  const harness = createHarness()
  await waitForChatGpt(harness, 'older')

  harness.adapter.supersedePending()
  assert.deepEqual(harness.clipboard, ['older'])

  harness.state.frontmost = BROWSER_PID
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)
  assert.equal(harness.pasted.length, 0)
})

test('returning exactly at the time limit copies instead of pasting', async () => {
  const harness = createHarness()
  await waitForChatGpt(harness)

  // The computer slept: no poll ran until after the limit, and the person is already back.
  harness.state.now += TARGETED_INSERT_TIMING.pendingTimeoutMilliseconds
  harness.state.frontmost = BROWSER_PID
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, ['hello world'])
})

test('a time limit that passes while the returning app settles still copies', async () => {
  const harness = createHarness()
  await waitForChatGpt(harness)

  // The person returns just before the limit, and the settle delay runs past it.
  await harness.advance(TARGETED_INSERT_TIMING.pendingTimeoutMilliseconds - 1_000)
  harness.state.frontmost = BROWSER_PID
  harness.state.nextSleepOverrun = 2_000
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, ['hello world'])
})

/** Both real adapters, with the keyboard automation paused until the test releases it. */
const composeWithRealClipboard = (
  initialClipboard = 'previous'
): {
  adapter: TargetedExternalInsertAdapter
  clipboard: { value: string }
  keystrokes: string[]
  state: { frontmost: number | null; now: number }
  pausePreparation(): () => void
  advance(milliseconds: number): Promise<void>
} => {
  const clipboard = { value: initialClipboard }
  const keystrokes: string[] = []
  const state = { frontmost: NOTES_PID as number | null, now: 0 }
  let gate: Promise<void> | null = null
  let scheduled: Array<{ at: number; callback: () => void; cancelled: boolean }> = []
  const schedule = (callback: () => void, milliseconds: number): (() => void) => {
    const task = { at: state.now + milliseconds, callback, cancelled: false }
    scheduled.push(task)
    return () => {
      task.cancelled = true
    }
  }
  const clock = {
    now: () => state.now,
    sleep: async (milliseconds: number) => {
      state.now += milliseconds
    },
    schedule
  }
  const inner = new ClipboardExternalInsertAdapter<string>(
    {
      capture: () => (clipboard.value === '' ? null : clipboard.value),
      writeText: (text) => {
        clipboard.value = text
      },
      readText: () => clipboard.value,
      restore: (snapshot) => {
        clipboard.value = snapshot
      },
      clear: () => {
        clipboard.value = ''
      }
    },
    {
      prepare: async () => {
        if (gate) await gate
      },
      paste: () => void keystrokes.push(clipboard.value)
    },
    { ...clock, schedule: (callback, milliseconds) => void schedule(callback, milliseconds) },
    'darwin'
  )
  const adapter = new TargetedExternalInsertAdapter(
    inner,
    {
      captureFocusedTarget: () => ({
        processId: BROWSER_PID,
        appName: 'ChatGPT',
        elementId: null,
        writable: false
      }),
      getFrontmostProcessId: () => state.frontmost,
      isElementFocused: () => null,
      insertIntoElement: () => 'unavailable',
      releaseElement: () => undefined,
      activateProcess: () => true,
      isProcessRunning: () => true
    },
    { show: () => undefined, hide: () => undefined },
    {
      writeText: (text) => {
        clipboard.value = text
      }
    },
    OWN_PID,
    clock
  )
  return {
    adapter,
    clipboard,
    keystrokes,
    state,
    pausePreparation: () => {
      let release!: () => void
      gate = new Promise((resolve) => {
        release = resolve
      })
      return () => {
        gate = null
        release()
      }
    },
    advance: async (milliseconds) => {
      const until = state.now + milliseconds
      for (;;) {
        const due = scheduled
          .filter((task) => !task.cancelled && task.at <= until)
          .sort((left, right) => left.at - right.at)[0]
        if (!due) break
        scheduled = scheduled.filter((task) => task !== due)
        state.now = Math.max(state.now, due.at)
        due.callback()
        await settle()
      }
      state.now = Math.max(state.now, until)
    }
  }
}

test('an unreadable foreground app does not let a paste reach the app the person moved to', async () => {
  const composed = composeWithRealClipboard()
  composed.adapter.captureTarget('s1')
  composed.state.frontmost = null
  const release = composed.pausePreparation()
  const inserting = composed.adapter.insert(request('s1'))
  await settle()
  // The keyboard automation finishes loading after the person has moved to Notes.
  composed.state.frontmost = NOTES_PID
  release()
  await inserting

  assert.deepEqual(composed.keystrokes, [])
  assert.equal(composed.clipboard.value, 'previous')
})

test('cancelling while the return-paste prepares leaves the transcript on the clipboard', async () => {
  const cancellations: Array<[string, (adapter: TargetedExternalInsertAdapter) => void]> = [
    ['Copy', (adapter) => adapter.copyInstead()],
    ['a newer dictation', (adapter) => adapter.supersedePending()],
    ['quitting', (adapter) => adapter.dispose()]
  ]
  for (const [name, cancel] of cancellations) {
    const composed = composeWithRealClipboard()
    composed.adapter.captureTarget('s1')
    await composed.adapter.insert(request('s1', 'dictated'))
    assert.equal(composed.clipboard.value, 'previous', name)

    const release = composed.pausePreparation()
    composed.state.frontmost = BROWSER_PID
    await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
    cancel(composed.adapter)
    release()
    await settle()

    assert.deepEqual(composed.keystrokes, [], name)
    assert.equal(composed.clipboard.value, 'dictated', name)
  }
})

test('a newer insert waits for a cancelled return-paste and then keeps both texts safe', async () => {
  const composed = composeWithRealClipboard()
  composed.adapter.captureTarget('s1')
  await composed.adapter.insert(request('s1', 'older'))

  const release = composed.pausePreparation()
  composed.state.frontmost = BROWSER_PID
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  // A second dictation for ChatGPT finishes while the first is still preparing to paste.
  composed.adapter.captureTarget('s2')
  const newer = composed.adapter.insert(request('s2', 'newer'))
  release()
  await newer

  assert.deepEqual(composed.keystrokes, ['newer'])
  await composed.advance(1_000)
  // The older dictation is what the clipboard holds once the newer paste is restored.
  assert.equal(composed.clipboard.value, 'older')
})

const browserField = { processId: BROWSER_PID, appName: 'ChatGPT', elementId: 11, writable: false }

test('clicking out of the text box within the same app waits instead of pasting elsewhere', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = false
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.nudges, [{ kind: 'waiting', appName: 'ChatGPT', returnTo: 'field' }])

  // Still somewhere else on the page.
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 5)
  assert.equal(harness.pasted.length, 0)

  harness.state.focused = true
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  assert.equal(harness.pasted.length, 1)
  assert.deepEqual(harness.nudges.at(-1), { kind: 'inserted', appName: 'ChatGPT' })
  assert.deepEqual(harness.released, [11])
})

test('still in the same text box inserts right away with no message', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = true
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 1)
  assert.deepEqual(harness.nudges, [])
})

test('an app that cannot report focus keeps the app-level behavior', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = null
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 1)
  assert.deepEqual(harness.nudges, [])
})

test('clicking out of a native text field within the same app writes it in the background', async () => {
  const harness = createHarness()
  harness.state.backgroundResult = 'inserted'
  harness.adapter.captureTarget('s1')
  harness.state.focused = false
  await harness.adapter.insert(request('s1'))

  assert.deepEqual(harness.backgroundWrites, [{ elementId: 7, text: 'hello world' }])
  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.nudges, [{ kind: 'inserted', appName: 'Notes' }])
})

test('Insert after clicking out puts the cursor back in the original text box and pastes', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = false
  await harness.adapter.insert(request('s1'))

  // The person clicked onto the page; a paste now would land nowhere.
  harness.adapter.insertNow()
  await settle()
  assert.equal(harness.pasted.length, 0)
  assert.equal(harness.state.focused, true)

  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  assert.deepEqual(harness.activated, [])
  assert.equal(harness.pasted.length, 1)
  assert.deepEqual(harness.nudges.at(-1), { kind: 'inserted', appName: 'ChatGPT' })
})

test('Insert copies instead when the app will not put the cursor back', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = false
  harness.state.refocusWorks = false
  await harness.adapter.insert(request('s1'))

  harness.adapter.insertNow()
  await settle()
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, ['hello world'])
  assert.deepEqual(
    harness.nudges.at(-1) === 'hidden' ? harness.nudges.at(-2) : harness.nudges.at(-1),
    {
      kind: 'copied'
    }
  )
})

test('switching apps during the final focus lookup never pastes into the new app', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = true
  // The first lookup decides to insert; during the final pre-paste lookup the person switches away.
  harness.state.onFocusQuery = (count) => {
    if (count === 2) harness.state.frontmost = NOTES_PID
  }
  await harness.adapter.insert(request('s1'))

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.nudges, [{ kind: 'waiting', appName: 'ChatGPT', returnTo: 'field' }])
})

test('a time limit that passes during the final focus lookup copies instead of pasting', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = false
  await harness.adapter.insert(request('s1'))

  await harness.advance(TARGETED_INSERT_TIMING.pendingTimeoutMilliseconds - 1_000)
  harness.state.focused = true
  let queriesAfterReturn = 0
  harness.state.onFocusQuery = () => {
    queriesAfterReturn += 1
    // The poll and post-settle checks pass; the lookup inside the final pre-paste check is slow.
    if (queriesAfterReturn === 3) harness.state.now += 5_000
  }
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)

  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, ['hello world'])
})

test('clicking Insert now twice inserts the transcript once', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = false
  await harness.adapter.insert(request('s1'))

  harness.adapter.insertNow()
  harness.adapter.insertNow()
  await settle()
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)

  assert.equal(harness.pasted.length, 1)
})

test('Insert now during a return-paste already under way does not start a second one', async () => {
  const composed = composeWithRealClipboard()
  composed.adapter.captureTarget('s1')
  await composed.adapter.insert(request('s1', 'dictated'))

  const release = composed.pausePreparation()
  composed.state.frontmost = BROWSER_PID
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  composed.adapter.insertNow()
  composed.adapter.insertNow()
  release()
  await settle()
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)

  assert.deepEqual(composed.keystrokes, ['dictated'])
})

test('closing the pill stops waiting without pasting or touching the clipboard', async () => {
  const harness = createHarness()
  await waitForChatGpt(harness)
  harness.adapter.dismiss()

  assert.deepEqual(harness.clipboard, [])
  assert.equal(harness.nudges.at(-1), 'hidden')
  harness.state.frontmost = BROWSER_PID
  await harness.advance(TARGETED_INSERT_TIMING.pendingTimeoutMilliseconds + 1_000)
  assert.equal(harness.pasted.length, 0)
  assert.deepEqual(harness.clipboard, [])
})

test('closing the pill while a return-paste prepares leaves the earlier clipboard alone', async () => {
  const composed = composeWithRealClipboard()
  composed.adapter.captureTarget('s1')
  await composed.adapter.insert(request('s1', 'dictated'))

  const release = composed.pausePreparation()
  composed.state.frontmost = BROWSER_PID
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  composed.adapter.dismiss()
  release()
  await settle()

  assert.deepEqual(composed.keystrokes, [])
  assert.equal(composed.clipboard.value, 'previous')
})

test('closing the pill during a return-paste leaves an empty clipboard empty', async () => {
  const composed = composeWithRealClipboard('')
  composed.adapter.captureTarget('s1')
  await composed.adapter.insert(request('s1', 'dictated'))

  const release = composed.pausePreparation()
  composed.state.frontmost = BROWSER_PID
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  composed.adapter.dismiss()
  release()
  await settle()

  assert.deepEqual(composed.keystrokes, [])
  assert.equal(composed.clipboard.value, '')
})

test('closing the pill during a return-paste keeps anything copied in the meantime', async () => {
  const composed = composeWithRealClipboard('')
  composed.adapter.captureTarget('s1')
  await composed.adapter.insert(request('s1', 'dictated'))

  const release = composed.pausePreparation()
  composed.state.frontmost = BROWSER_PID
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  // The person copies something else while the paste is still preparing.
  composed.clipboard.value = 'newer copy'
  composed.adapter.dismiss()
  release()
  await settle()

  assert.deepEqual(composed.keystrokes, [])
  assert.equal(composed.clipboard.value, 'newer copy')
})

test('Copy during a return-paste keeps the transcript even when the clipboard started empty', async () => {
  const composed = composeWithRealClipboard('')
  composed.adapter.captureTarget('s1')
  await composed.adapter.insert(request('s1', 'dictated'))

  const release = composed.pausePreparation()
  composed.state.frontmost = BROWSER_PID
  await composed.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds)
  composed.adapter.copyInstead()
  release()
  await settle()

  assert.deepEqual(composed.keystrokes, [])
  assert.equal(composed.clipboard.value, 'dictated')
})

test('Insert copies instead when the app stops answering after the cursor is put back', async () => {
  for (const failure of ['no answer', 'error'] as const) {
    const harness = createHarness()
    harness.state.target = browserField
    harness.adapter.captureTarget('s1')
    harness.state.frontmost = BROWSER_PID
    harness.state.focused = false
    harness.state.refocusWorks = false
    await harness.adapter.insert(request('s1'))

    // After the refocus attempt the app can no longer say where its cursor is.
    harness.state.onFocusQuery = () => {
      if (failure === 'error') throw new Error('lookup failed')
    }
    harness.adapter.insertNow()
    harness.state.focused = null
    await settle()
    await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)

    assert.equal(harness.pasted.length, 0, failure)
    assert.deepEqual(harness.clipboard, ['hello world'], failure)
    assert.ok(!harness.nudges.some((nudge) => nudge !== 'hidden' && nudge.kind === 'inserted'))
  }
})

test('Insert withholds the paste if confirmation is lost during the final check', async () => {
  const harness = createHarness()
  harness.state.target = browserField
  harness.adapter.captureTarget('s1')
  harness.state.frontmost = BROWSER_PID
  harness.state.focused = false
  await harness.adapter.insert(request('s1'))

  harness.adapter.insertNow()
  await settle()
  // Refocus worked, but by the final pre-paste check the app has stopped answering.
  let queries = 0
  harness.state.onFocusQuery = () => {
    queries += 1
    if (queries >= 3) harness.state.focused = null
  }
  await harness.advance(TARGETED_INSERT_TIMING.returnPollMilliseconds * 3)

  assert.equal(harness.pasted.length, 0)
  assert.ok(!harness.nudges.some((nudge) => nudge !== 'hidden' && nudge.kind === 'inserted'))
})
