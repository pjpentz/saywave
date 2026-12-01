import { useEffect, useLayoutEffect, useRef, useState, type FC, type ReactElement } from 'react'

type TooltipSide = 'top' | 'bottom' | 'left' | 'right'

interface TooltipProps {
  label: string
  children: ReactElement
  side?: TooltipSide
  delayMs?: number
}

/** Each side owns its own centring transform, so they must not be shared. */
const SIDE_POSITION: Readonly<Record<TooltipSide, string>> = {
  top: 'bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2',
  bottom: 'top-[calc(100%+8px)] left-1/2 -translate-x-1/2',
  left: 'right-[calc(100%+8px)] top-1/2 -translate-y-1/2',
  right: 'left-[calc(100%+8px)] top-1/2 -translate-y-1/2'
}

/**
 * Distance kept between a tooltip and the window edge when it has to be nudged
 * back inside.
 */
const EDGE_MARGIN = 4

/** Overlay-safe visual tooltip. It never participates in pointer hit-testing. */
const Tooltip: FC<TooltipProps> = ({ label, children, side = 'top', delayMs = 400 }) => {
  const [visible, setVisible] = useState(false)
  const [shift, setShift] = useState(0)
  const timerRef = useRef<number | null>(null)
  const tipRef = useRef<HTMLSpanElement>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    },
    []
  )

  /**
   * A centred `whitespace-nowrap` tooltip on an edge control overflows its
   * window and is clipped, because the overlay is only 32 px wider than the
   * pill on each side. Nudge it back inside rather than truncating the label.
   * Measured with no shift applied, since hiding resets it to zero.
   */
  useLayoutEffect(() => {
    if (!visible) {
      setShift(0)
      return
    }
    const tip = tipRef.current
    if (!tip) return
    const rect = tip.getBoundingClientRect()
    const overflowRight = rect.right - (window.innerWidth - EDGE_MARGIN)
    const overflowLeft = EDGE_MARGIN - rect.left
    if (overflowRight > 0) setShift(-overflowRight)
    else if (overflowLeft > 0) setShift(overflowLeft)
  }, [visible, label, side])

  const show = (): void => {
    timerRef.current = window.setTimeout(() => setVisible(true), delayMs)
  }
  const hide = (): void => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
    setVisible(false)
  }

  return (
    <span className="relative flex" onMouseEnter={show} onMouseLeave={hide}>
      {children}
      <span
        ref={tipRef}
        role="tooltip"
        style={shift === 0 ? undefined : { marginLeft: `${shift}px` }}
        className={`pointer-events-none absolute z-50 whitespace-nowrap rounded-md bg-primary-1 px-2 py-1 text-[11px] font-normal leading-4 text-text-icon-1 shadow-lg transition-opacity duration-[120ms] ${
          SIDE_POSITION[side]
        } ${visible ? 'opacity-100' : 'opacity-0'}`}
      >
        {label}
      </span>
    </span>
  )
}

export default Tooltip
