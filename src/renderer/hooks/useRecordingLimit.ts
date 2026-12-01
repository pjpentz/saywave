import { useEffect, useRef, useState } from 'react'

import type { RecordingLimitStage } from '@common/recordingLimits'

import { createRecordingLimitWatcher } from './recordingLimitWatcher'

export interface RecordingLimitOptions {
  /** Epoch ms acknowledged once capture is genuinely running. */
  startedAt: number | null
  /** The session this limit belongs to; a change re-arms against the new session. */
  sessionId: string | null
  active: boolean
  onLimitReached: () => void
  now?: () => number
}

/**
 * Binds the recording-limit watcher to one session's lifetime.
 *
 * The effect is keyed to the session, so a watcher armed for one recording can never
 * survive to stop the next: any change to the session, its start time, or whether it
 * is still recording disposes the old watcher. `onLimitReached` is held in a ref and
 * kept out of the dependencies because the call site passes an inline arrow, which
 * would otherwise re-arm the watcher on every render.
 */
export const useRecordingLimit = ({
  startedAt,
  sessionId,
  active,
  onLimitReached,
  now = Date.now
}: RecordingLimitOptions): RecordingLimitStage => {
  const [stage, setStage] = useState<RecordingLimitStage>('normal')
  const onLimitReachedRef = useRef(onLimitReached)
  onLimitReachedRef.current = onLimitReached

  useEffect(() => {
    setStage('normal')
    if (!active || startedAt === null || sessionId === null) return
    const watcher = createRecordingLimitWatcher(
      startedAt,
      {
        onStage: setStage,
        onLimitReached: () => onLimitReachedRef.current()
      },
      {
        now,
        setInterval: (handler, ms) => window.setInterval(handler, ms),
        clearInterval: (id) => window.clearInterval(id)
      }
    )
    return () => watcher.dispose()
  }, [active, now, sessionId, startedAt])

  return stage
}
