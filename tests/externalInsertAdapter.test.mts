import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ClipboardExternalInsertAdapter,
  FixtureExternalInsertAdapter,
  type ClipboardPort,
  type ExternalInsertClock,
  type PasteKeyboard,
  type TextKeyboard
} from '../src/main/features/transcription/ExternalInsertAdapter.ts'

interface Snapshot {
  text: string
}

const createClock = (): {
  clock: ExternalInsertClock
  sleeps: number[]
  scheduled: Array<{ callback: () => void; milliseconds: number }>
} => {
  const sleeps: number[] = []
  const scheduled: Array<{ callback: () => void; milliseconds: number }> = []
  return {
    clock: {
      now: () => 100,
      sleep: async (milliseconds) => void sleeps.push(milliseconds),
      schedule: (callback, milliseconds) => scheduled.push({ callback, milliseconds })
    },
    sleeps,
    scheduled
  }
}

test('clipboard insertion captures, writes, delays, pastes, and conditionally restores', async () => {
  let text = 'before'
  const calls: string[] = []
  const clipboard: ClipboardPort<Snapshot> = {
    capture: () => ({ text: 'before' }),
    writeText: (next) => {
      calls.push(`write:${next}`)
      text = next
    },
    readText: () => text,
    restore: (snapshot) => {
      calls.push(`restore:${snapshot.text}`)
      text = snapshot.text
    }
  }
  const keyboard: PasteKeyboard = { paste: (modifier) => calls.push(`paste:${modifier}`) }
  const { clock, sleeps, scheduled } = createClock()
  const adapter = new ClipboardExternalInsertAdapter(clipboard, keyboard, clock, 'darwin')

  await adapter.insert({ sessionId: 'session', text: 'fixture result', notBefore: 180 })
  assert.deepEqual(calls, ['write:fixture result', 'paste:command'])
  assert.deepEqual(sleeps, [80])
  assert.equal(scheduled[0]?.milliseconds, 400)
  scheduled[0]?.callback()
  assert.deepEqual(calls, ['write:fixture result', 'paste:command', 'restore:before'])
})

test('clipboard restoration lets a newer user copy win and chooses control off macOS', async () => {
  let text = 'before'
  const calls: string[] = []
  const clipboard: ClipboardPort<Snapshot> = {
    capture: () => ({ text: 'before' }),
    writeText: (next) => {
      text = next
    },
    readText: () => text,
    restore: () => calls.push('restore')
  }
  const keyboard: PasteKeyboard = { paste: (modifier) => calls.push(`paste:${modifier}`) }
  const { clock, scheduled } = createClock()
  const adapter = new ClipboardExternalInsertAdapter(clipboard, keyboard, clock, 'linux')

  await adapter.insert({ sessionId: 'session', text: 'fixture result', notBefore: 0 })
  text = 'user copy'
  scheduled[0]?.callback()
  assert.deepEqual(calls, ['paste:control'])
})

test('clipboard capture and delayed restore failures do not reject an inserted transcript', async () => {
  const calls: string[] = []
  const clipboard: ClipboardPort<Snapshot> = {
    capture: () => {
      throw new Error('unavailable')
    },
    writeText: (text) => calls.push(`write:${text}`),
    readText: () => {
      throw new Error('unavailable')
    },
    restore: () => calls.push('restore')
  }
  const keyboard: PasteKeyboard = { paste: () => calls.push('paste') }
  const { clock, scheduled } = createClock()
  const adapter = new ClipboardExternalInsertAdapter(clipboard, keyboard, clock)

  await adapter.insert({ sessionId: 'session', text: 'fixture result', notBefore: 0 })
  assert.deepEqual(calls, ['write:fixture result', 'paste'])
  assert.deepEqual(scheduled, [])

  const restoreFailureAdapter = new ClipboardExternalInsertAdapter(
    {
      capture: () => ({ text: 'before' }),
      writeText: (text) => calls.push(`write:${text}`),
      readText: () => 'fixture result',
      restore: () => {
        throw new Error('unavailable')
      }
    },
    keyboard,
    clock
  )
  await restoreFailureAdapter.insert({ sessionId: 'session', text: 'fixture result', notBefore: 0 })
  scheduled.at(-1)?.callback()
  assert.equal(calls.includes('restore'), false)
})

test('fixture insertion types only the manifest-derived expected result without a clipboard port', async () => {
  const typed: string[] = []
  const keyboard: TextKeyboard = { typeText: (text) => typed.push(text) }
  const { clock, sleeps } = createClock()
  const adapter = new FixtureExternalInsertAdapter('expected fixture result', keyboard, clock)

  await adapter.insert({ sessionId: 'session', text: 'expected fixture result', notBefore: 150 })
  assert.deepEqual(typed, ['expected fixture result'])
  assert.deepEqual(sleeps, [50])
  await assert.rejects(
    adapter.insert({ sessionId: 'session', text: 'unexpected', notBefore: 0 }),
    /unexpected transcript/
  )
})
