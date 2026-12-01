import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createSoundCueScheduler,
  SOUND_CUE_NOTES,
  type SessionSoundEvent,
  type SoundCue
} from '../src/renderer/hooks/SoundCueScheduler.ts'

const recordingPort = (): { played: SoundCue[]; play(cue: SoundCue): void } => ({
  played: [],
  play(cue) {
    this.played.push(cue)
  }
})

test('start, stop, and cancel each play their own cue and errors play none', () => {
  const port = recordingPort()
  const scheduler = createSoundCueScheduler(port)

  for (const event of ['start', 'stop', 'cancel', 'error'] satisfies SessionSoundEvent[]) {
    scheduler.play(event, 'session-1', true)
  }

  assert.deepEqual(port.played, ['start', 'stop', 'cancel'])
})

test('a session plays its start cue once, on recording-live, and not again when the start follows', () => {
  const port = recordingPort()
  const scheduler = createSoundCueScheduler(port)

  scheduler.play('start', 'session-1', true) // recording-live arrived first
  scheduler.play('start', 'session-1', true) // the start event after the foreground lookup
  scheduler.play('start', 'session-2', true) // the next dictation gets its own cue

  assert.deepEqual(port.played, ['start', 'start'])
})

test('the Play sounds toggle silences every cue', () => {
  const port = recordingPort()
  const scheduler = createSoundCueScheduler(port)

  for (const event of ['start', 'stop', 'cancel', 'error'] satisfies SessionSoundEvent[]) {
    scheduler.play(event, 'session-1', false)
  }

  assert.deepEqual(port.played, [])
})

test('start and stop are the same two notes in opposite directions, cancel is one low tick', () => {
  const frequencies = (cue: SoundCue): number[] => SOUND_CUE_NOTES[cue].map((n) => n.frequencyHz)
  const totalMs = (cue: SoundCue): number =>
    SOUND_CUE_NOTES[cue].reduce((sum, note) => sum + note.durationMs, 0)

  assert.deepEqual(frequencies('stop'), [...frequencies('start')].reverse())
  assert.ok(frequencies('start')[0] < frequencies('start')[1], 'start rises')
  assert.equal(SOUND_CUE_NOTES.cancel.length, 1)
  assert.ok(
    SOUND_CUE_NOTES.cancel[0].frequencyHz < Math.min(...frequencies('start')),
    'cancel sits below the start and stop notes'
  )
  for (const cue of ['start', 'stop', 'cancel'] satisfies SoundCue[]) {
    assert.ok(totalMs(cue) <= 130, `${cue} stays short`)
    for (const note of SOUND_CUE_NOTES[cue]) assert.ok(note.peakGain <= 0.15, `${cue} stays quiet`)
  }
})
