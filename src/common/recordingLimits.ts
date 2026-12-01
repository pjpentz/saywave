/**
 * The one product limit on recording length, shared by the overlay's warning and
 * its self-stop so the two can never disagree.
 *
 * At the 16 kHz mono capture rate a recording accumulates 32,000 bytes per second,
 * so the 25 MB renderer-to-main budget is exhausted at 819s. Stopping at 780s
 * leaves roughly 39s of headroom, which absorbs a late timer tick and the final
 * chunk still in flight when the recorder stops. Raising the stop without raising
 * that budget would put a recording back at risk of being rejected as oversized —
 * the exact failure this limit exists to prevent.
 */

export const RECORDING_WARNING_SECONDS = 12 * 60
export const RECORDING_LIMIT_SECONDS = 13 * 60

export type RecordingLimitStage = 'normal' | 'warning' | 'reached'

/**
 * Finite copy for the overlay's warning. It states the limit rather than counting
 * down, so the sentence stays correct whichever layout renders it.
 */
export const RECORDING_LIMIT_NOTICE = `Dictation stops at ${RECORDING_LIMIT_SECONDS / 60} minutes`

/**
 * Derives elapsed time from the recording's start instead of counting ticks, so a
 * throttled or suspended renderer resolves to the true elapsed time on its next
 * tick rather than drifting.
 */
export const getElapsedRecordingSeconds = (startedAt: number, now: number): number =>
  Math.max(0, Math.floor((now - startedAt) / 1000))

export const getRecordingLimitStage = (elapsedSeconds: number): RecordingLimitStage => {
  if (elapsedSeconds >= RECORDING_LIMIT_SECONDS) return 'reached'
  if (elapsedSeconds >= RECORDING_WARNING_SECONDS) return 'warning'
  return 'normal'
}
