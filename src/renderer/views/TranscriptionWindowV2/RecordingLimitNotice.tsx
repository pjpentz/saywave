import { useEffect, useState, type FC } from 'react'

import {
  MENU,
  MOTION,
  PILL,
  getLimitNoticeSize,
  shouldPlaceLimitNoticeAbove,
  type OverlayLayout
} from '@common/overlayGeometry'
import { RECORDING_LIMIT_NOTICE } from '@common/recordingLimits'

interface RecordingLimitNoticeProps {
  layout: OverlayLayout
}

/**
 * States the recording limit above the pill once the warning threshold passes.
 *
 * It appears in both layouts — the collapsed pill has no timer, so this is its only
 * signal. Placement reuses the menus' main-owned display metrics so a pill near the
 * top of the work area flips the notice below instead of drawing it off-screen, and
 * the panel stays non-interactive so it never changes the overlay's hit testing.
 */
const RecordingLimitNotice: FC<RecordingLimitNoticeProps> = ({ layout }) => {
  const size = getLimitNoticeSize()
  const pillHalfHeight = PILL[layout].height / 2
  const [placement, setPlacement] = useState<'above' | 'below'>('above')

  useEffect(() => {
    let disposed = false
    void window.api.getOverlayDisplayMetrics(layout).then((metrics) => {
      if (!disposed && metrics) {
        setPlacement(
          shouldPlaceLimitNoticeAbove(metrics.pillBounds, metrics.workArea, size.height)
            ? 'above'
            : 'below'
        )
      }
    })
    return () => {
      disposed = true
    }
  }, [layout, size.height])

  return (
    <div
      role="status"
      data-overlay-limit-notice="true"
      data-overlay-placement={placement}
      className="pointer-events-none absolute left-1/2 z-30 flex -translate-x-1/2 items-center justify-center rounded-full bg-container-1 px-3 text-[12px] font-medium text-text-icon-2"
      style={{
        width: size.width,
        height: size.height,
        top: placement === 'below' ? `calc(50% + ${pillHalfHeight}px + ${MENU.gap}px)` : undefined,
        bottom:
          placement === 'above' ? `calc(50% + ${pillHalfHeight}px + ${MENU.gap}px)` : undefined,
        filter: 'drop-shadow(0 12px 12px rgba(0,0,0,0.08))',
        transition: `opacity ${MOTION.base}ms ${MOTION.easing}`
      }}
    >
      {RECORDING_LIMIT_NOTICE}
    </div>
  )
}

export default RecordingLimitNotice
