/**
 * Maps overlay session events to the short audio cues other dictation apps play,
 * and holds the tone shapes so the audio port stays a thin scheduler. Errors
 * carry no cue: the overlay message already says what happened, and a sound
 * there would be mistaken for a start or stop.
 */
export type SoundCue = 'start' | 'stop' | 'cancel'

export type SessionSoundEvent = 'start' | 'stop' | 'cancel' | 'error'

export interface SoundCueNote {
  frequencyHz: number
  durationMs: number
  /** Linear gain peak. Kept far below full scale so cues sit under the system alert sound. */
  peakGain: number
}

export interface SoundCuePort {
  play(cue: SoundCue): void
}

export interface SoundCueScheduler {
  /**
   * Plays the cue for an event. A session's start cue plays once, on whichever
   * of recording-live or the start event reaches the overlay first.
   */
  play(event: SessionSoundEvent, sessionId: string, enabled: boolean): void
}

const CUE_PEAK_GAIN = 0.12
const CUE_NOTE_MS = 60

/** Start rises, stop falls with the same two notes, cancel is a single low tick. */
export const SOUND_CUE_NOTES: Readonly<Record<SoundCue, readonly SoundCueNote[]>> = {
  start: [
    { frequencyHz: 660, durationMs: CUE_NOTE_MS, peakGain: CUE_PEAK_GAIN },
    { frequencyHz: 880, durationMs: CUE_NOTE_MS, peakGain: CUE_PEAK_GAIN }
  ],
  stop: [
    { frequencyHz: 880, durationMs: CUE_NOTE_MS, peakGain: CUE_PEAK_GAIN },
    { frequencyHz: 660, durationMs: CUE_NOTE_MS, peakGain: CUE_PEAK_GAIN }
  ],
  cancel: [{ frequencyHz: 220, durationMs: 45, peakGain: CUE_PEAK_GAIN * 0.6 }]
}

const SESSION_SOUND_CUES: Readonly<Record<SessionSoundEvent, SoundCue | null>> = {
  start: 'start',
  stop: 'stop',
  cancel: 'cancel',
  error: null
}

export const resolveSoundCue = (event: SessionSoundEvent): SoundCue | null =>
  SESSION_SOUND_CUES[event]

export const createSoundCueScheduler = (port: SoundCuePort): SoundCueScheduler => {
  let startCueSessionId: string | null = null
  return {
    play(event, sessionId, enabled) {
      if (event === 'start') {
        if (startCueSessionId === sessionId) return
        startCueSessionId = sessionId
      }
      if (!enabled) return
      const cue = resolveSoundCue(event)
      if (cue) port.play(cue)
    }
  }
}
