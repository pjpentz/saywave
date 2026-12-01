import {
  getElapsedRecordingSeconds,
  getRecordingLimitStage,
  type RecordingLimitStage
} from '@common/recordingLimits'

export const RECORDING_LIMIT_TICK_MS = 500

export interface RecordingLimitWatcherPorts {
  now(): number
  setInterval(handler: () => void, ms: number): number
  clearInterval(id: number): void
}

export interface RecordingLimitWatcherCallbacks {
  onStage(stage: RecordingLimitStage): void
  onLimitReached(): void
}

export interface RecordingLimitWatcher {
  dispose(): void
}

/**
 * Watches one recording against the shared limit, with the clock and timer injected
 * so the behaviour that matters is testable without a renderer.
 *
 * `onLimitReached` fires at most once: the latch and the `clearInterval` inside the
 * evaluation both close the window, so a self-stop cannot be issued twice for one
 * recording however the ticks land. Each tick recomputes elapsed time from the start
 * instant rather than counting ticks, so a throttled or suspended renderer resolves
 * to the true elapsed time on its next tick instead of drifting.
 */
export const createRecordingLimitWatcher = (
  startedAt: number,
  callbacks: RecordingLimitWatcherCallbacks,
  ports: RecordingLimitWatcherPorts
): RecordingLimitWatcher => {
  let reached = false
  let disposed = false

  const evaluate = (): void => {
    if (disposed) return
    const stage = getRecordingLimitStage(getElapsedRecordingSeconds(startedAt, ports.now()))
    callbacks.onStage(stage)
    if (stage !== 'reached' || reached) return
    reached = true
    ports.clearInterval(id)
    callbacks.onLimitReached()
  }

  const id = ports.setInterval(evaluate, RECORDING_LIMIT_TICK_MS)
  evaluate()

  return {
    dispose: (): void => {
      if (disposed) return
      disposed = true
      ports.clearInterval(id)
    }
  }
}
