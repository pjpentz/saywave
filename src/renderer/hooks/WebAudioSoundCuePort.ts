import { SOUND_CUE_NOTES, type SoundCuePort } from './SoundCueScheduler'

/** Short ramps keep the sine notes click-free at both ends. */
const ATTACK_SECONDS = 0.008
const RELEASE_SECONDS = 0.02
/** The output stream is released this long after a cue ends so idle overlays cost nothing. */
const SUSPEND_AFTER_MS = 400

/**
 * Plays cues with Web Audio so no audio assets ship and every machine hears the
 * same thing. The context is created on first use and suspended between cues.
 * Playback is best effort: a missing or failing output device never affects the
 * session, which main owns.
 */
export const createWebAudioSoundCuePort = (
  createContext: () => AudioContext = () => new window.AudioContext()
): SoundCuePort => {
  let context: AudioContext | null = null
  let suspendHandle: number | null = null

  return {
    play(cue) {
      try {
        context ??= createContext()
        if (suspendHandle !== null) {
          window.clearTimeout(suspendHandle)
          suspendHandle = null
        }
        if (context.state === 'suspended') void context.resume()

        let at = context.currentTime + 0.005
        for (const note of SOUND_CUE_NOTES[cue]) {
          const seconds = note.durationMs / 1000
          const oscillator = context.createOscillator()
          oscillator.type = 'sine'
          oscillator.frequency.value = note.frequencyHz
          const gain = context.createGain()
          gain.gain.setValueAtTime(0, at)
          gain.gain.linearRampToValueAtTime(note.peakGain, at + ATTACK_SECONDS)
          gain.gain.setValueAtTime(note.peakGain, at + seconds - RELEASE_SECONDS)
          gain.gain.linearRampToValueAtTime(0, at + seconds)
          oscillator.connect(gain).connect(context.destination)
          oscillator.start(at)
          oscillator.stop(at + seconds + 0.01)
          at += seconds
        }

        const totalMs = SOUND_CUE_NOTES[cue].reduce((sum, note) => sum + note.durationMs, 0)
        const idleContext = context
        suspendHandle = window.setTimeout(() => {
          suspendHandle = null
          void idleContext.suspend().catch(() => undefined)
        }, totalMs + SUSPEND_AFTER_MS)
      } catch {
        // Cues are feedback only; the recording itself is unaffected.
      }
    }
  }
}
