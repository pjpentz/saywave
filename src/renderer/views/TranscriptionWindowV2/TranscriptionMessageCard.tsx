import { useEffect, useLayoutEffect, useRef, useState, type FC } from 'react'
import { AlertCircle, AlertTriangle, X } from 'lucide-react'

import {
  MENU,
  MESSAGE_CARD,
  MOTION,
  PILL,
  shouldOpenMenuAbove,
  type OverlayLayout
} from '@common/overlayGeometry'
import { TranscriptionErrorCode } from '@common/ipcEvents'

interface TranscriptionMessageCardProps {
  sessionId: string
  layout: OverlayLayout
  level: 'error' | 'warning'
  text: string
  code?: TranscriptionErrorCode
  onDismiss: () => void
  onRetry: () => void
}

const TranscriptionMessageCard: FC<TranscriptionMessageCardProps> = ({
  sessionId,
  layout,
  level,
  text,
  code,
  onDismiss,
  onRetry
}) => {
  const cardRef = useRef<HTMLDivElement>(null)
  const [placement, setPlacement] = useState<'above' | 'below'>('above')

  useEffect(() => {
    let disposed = false
    void window.api.getOverlayDisplayMetrics(layout).then((metrics) => {
      if (!disposed && metrics) {
        const contentHeight = Math.max(
          MESSAGE_CARD.height,
          Math.ceil(cardRef.current?.getBoundingClientRect().height ?? 0)
        )
        setPlacement(
          shouldOpenMenuAbove(metrics.pillBounds, metrics.workArea, contentHeight)
            ? 'above'
            : 'below'
        )
      }
    })
    return () => {
      disposed = true
    }
  }, [layout, text])

  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card) return
    const report = (): void => {
      const rect = card.getBoundingClientRect()
      window.api.setOverlayV2MessageBounds({
        sessionId,
        bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      })
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(card)
    return () => {
      observer.disconnect()
      window.api.setOverlayV2MessageBounds({ sessionId, bounds: null })
    }
  }, [placement, sessionId])

  const Icon = level === 'error' ? AlertCircle : AlertTriangle
  const title =
    code === TranscriptionErrorCode.NO_SPEECH_DETECTED
      ? 'No speech detected'
      : level === 'error'
        ? 'Transcription failed'
        : 'Check your dictation'
  const pillHalfHeight = PILL[layout].height / 2

  return (
    <section
      ref={cardRef}
      role="alertdialog"
      aria-label={title}
      aria-describedby="overlay-message-text"
      data-overlay-interactive="true"
      data-overlay-message={level}
      data-overlay-placement={placement}
      className="no-drag absolute left-1/2 z-40 flex -translate-x-1/2 flex-col rounded-2xl bg-container-1 px-4 py-3 text-text-icon-5"
      style={{
        width: MESSAGE_CARD.width,
        minHeight: MESSAGE_CARD.height,
        top: placement === 'below' ? `calc(50% + ${pillHalfHeight}px + ${MENU.gap}px)` : undefined,
        bottom:
          placement === 'above' ? `calc(50% + ${pillHalfHeight}px + ${MENU.gap}px)` : undefined,
        filter: 'drop-shadow(0 12px 12px rgba(0,0,0,0.08))',
        animation: `overlay-menu-content-in ${MOTION.fast}ms ${MOTION.easing}`
      }}
    >
      <div className="flex items-start gap-3">
        <Icon
          aria-hidden="true"
          className={level === 'error' ? 'mt-0.5 text-status-error' : 'mt-0.5 text-status-warning'}
          size={18}
          strokeWidth={1.75}
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-xs font-medium leading-5">{title}</h2>
          <p
            id="overlay-message-text"
            className="break-words text-[11px] leading-4 text-text-icon-3"
          >
            {text}
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss message"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-text-icon-2 hover:bg-secondary-1"
          onClick={onDismiss}
        >
          <X size={15} strokeWidth={1.5} />
        </button>
      </div>
      <div className="mt-auto flex justify-end gap-2 pt-3">
        <button
          type="button"
          className="h-7 rounded-md px-3 text-[11px] font-medium text-text-icon-3 hover:bg-secondary-1"
          onClick={onDismiss}
        >
          Dismiss
        </button>
        <button
          type="button"
          className="h-7 rounded-md bg-primary-1 px-3 text-[11px] font-medium text-container-1"
          onClick={onRetry}
        >
          Try again
        </button>
      </div>
    </section>
  )
}

export default TranscriptionMessageCard
