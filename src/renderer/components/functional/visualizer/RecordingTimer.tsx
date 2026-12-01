import { FC, useEffect, useRef, useState } from 'react'

import { getRecordingTimerHorizontalScale } from '@common/overlayGeometry'
import type { RecordingLimitStage } from '@common/recordingLimits'

import { startRecordingTimer, type RecordingTimerPort } from './recordingTimerTicker'

export interface RecordingTimerProps {
  /** Epoch ms acknowledged immediately after capture genuinely starts. */
  startedAt?: number
  /** Stops the display at its last rendered value once recording has ended. */
  frozen: boolean
  /** Owned by the overlay so the timer and the self-stop share one clock. */
  limitStage?: RecordingLimitStage
  className?: string
}

const format = (totalSeconds: number): string => {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

const browserTimerPort: RecordingTimerPort = {
  now: () => Date.now(),
  setInterval: (callback, milliseconds) => window.setInterval(callback, milliseconds),
  clearInterval: (timer) => window.clearInterval(timer as number)
}

/**
 * RecordingTimer: elapsed recording time (m:ss) for the overlay's top-right
 * corner. Tabular numerals so the width stays stable while counting.
 */
const RecordingTimer: FC<RecordingTimerProps> = ({
  startedAt,
  frozen,
  limitStage = 'normal',
  className
}) => {
  const legacyFallbackRef = useRef(Date.now())
  const effectiveStartedAt = startedAt ?? legacyFallbackRef.current
  const [seconds, setSeconds] = useState(0)
  // The fixed 40px design slot fits m:ss up to two-digit minutes at the
  // specified typography. Keep longer recordings visible without moving
  // adjacent controls or widening it.
  const horizontalScale = getRecordingTimerHorizontalScale(seconds)

  useEffect(() => {
    return startRecordingTimer({
      frozen,
      startedAt: effectiveStartedAt,
      onSeconds: setSeconds,
      port: browserTimerPort
    })
  }, [effectiveStartedAt, frozen])

  return (
    <span
      // The pill's container sets the default colour, so the warning has to be
      // applied here to win. No semantic danger token exists yet; this follows
      // TranscriptionMessageCard's existing precedent.
      className={[className, limitStage === 'normal' ? '' : 'text-red-500']
        .filter(Boolean)
        .join(' ')}
      style={{
        fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
        fontSize: 12,
        fontWeight: 500,
        letterSpacing: '0.625px',
        fontVariantNumeric: 'tabular-nums',
        display: 'inline-block',
        whiteSpace: 'nowrap',
        transform: `scaleX(${horizontalScale})`,
        transformOrigin: 'center'
      }}
      aria-label="Recording time"
    >
      {format(seconds)}
    </span>
  )
}

export default RecordingTimer
