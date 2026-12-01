import { useEffect, useLayoutEffect, useRef, useState, type FC, type ReactElement } from 'react'

import {
  COLLAPSED_PILL,
  EXPANDED_PILL,
  MOTION,
  PILL,
  VISUALIZER_CANVAS,
  type OverlayLayout
} from '@common/overlayGeometry'
import { PRODUCT_NAME, TRANSFORMS_LABEL } from '@common/product'
import { RECORDING_ACTION_COPY } from '@common/recordingActionCopy'

import ProcessingLoader from '../../components/functional/visualizer/ProcessingLoader'
import RecordingTimer from '../../components/functional/visualizer/RecordingTimer'
import VisualizerCanvas from '../../components/functional/visualizer/VisualizerCanvas'
import type { VoiceFeatures } from '@common/voiceFeatures'
import type {
  VisualizerPaletteId,
  VisualizerStyleId
} from '../../components/functional/visualizer/visualizerCore'
import {
  IconCheck,
  IconChevronDown,
  IconEllipsisVertical,
  IconSquareFilled,
  IconX
} from '../../components/ui/icons'
import Tooltip from '../../components/ui/Tooltip'
import type { EffectiveTheme } from '../../hooks/useTheme'
import type { V2TranscriptionPhase } from '../../hooks/useTranscriptionV2'
import type { RecordingLimitStage } from '@common/recordingLimits'

interface RecordingPillProps {
  sessionId: string
  phase: V2TranscriptionPhase
  layout: OverlayLayout
  limitStage: RecordingLimitStage
  hovered: boolean
  startedAt: number | null
  voiceFeaturesRef: { current: VoiceFeatures }
  styleId: VisualizerStyleId
  paletteId: VisualizerPaletteId
  theme: EffectiveTheme
  refinementLabel: string
  /** Null when no transform is selected — a model is meaningless without one. */
  modelLabel: string | null
  refinementTooltip: string
  transformsAvailable: boolean
  cancelShortcut: string
  insertShortcut: string
  reviewShortcut: string
  onCancel: () => void
  onInsert: () => void
  onReview: () => void
  onMore: () => void
  onRefinement: () => void
}

const LiveVisualizerLayer: FC<{
  voiceFeaturesRef: { current: VoiceFeatures }
  styleId: VisualizerStyleId
  paletteId: VisualizerPaletteId
  theme: EffectiveTheme
  presentation: 'tape' | 'compact'
}> = ({ voiceFeaturesRef, styleId, paletteId, theme, presentation }) => {
  return (
    <VisualizerCanvas
      voiceFeaturesRef={voiceFeaturesRef}
      styleId={styleId}
      paletteId={paletteId}
      theme={theme}
      presentation={presentation}
      className="h-12 w-[182px]"
      aria-label="Live dictation visualizer"
    />
  )
}

/**
 * The chip already shows its full text when it fits, so a tooltip there would only
 * repeat it; it earns its place solely when truncation hides part of the label.
 */
const MaybeTooltip: FC<{ label: string; show: boolean; children: ReactElement }> = ({
  label,
  show,
  children
}) => (show ? <Tooltip label={label}>{children}</Tooltip> : children)

const RecordingPill: FC<RecordingPillProps> = ({
  sessionId,
  phase,
  layout,
  limitStage,
  hovered,
  startedAt,
  voiceFeaturesRef,
  styleId,
  paletteId,
  theme,
  refinementLabel,
  modelLabel,
  refinementTooltip,
  transformsAvailable,
  cancelShortcut,
  insertShortcut,
  reviewShortcut,
  onCancel,
  onInsert,
  onReview,
  onMore,
  onRefinement
}) => {
  const [entered, setEntered] = useState(false)
  const transformChipLabelRef = useRef<HTMLSpanElement>(null)
  const [transformChipTruncated, setTransformChipTruncated] = useState(false)
  const collapsed = layout === 'collapsed'
  const processing = phase !== 'starting' && phase !== 'recording'
  const finalizing = phase === 'finalizing' || phase === 'exiting'
  const exiting = phase === 'exiting'
  const transformLabel = refinementLabel === 'No refinement' ? 'No transform' : refinementLabel
  const transformTooltip = refinementTooltip.replace(/^No refinement\b/, 'No transform')

  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  // Selected transforms fill the available slot and may truncate. The empty selection
  // hugs its short label so the chevron reads as part of the control instead of floating.
  useLayoutEffect(() => {
    const label = transformChipLabelRef.current
    if (!label) return
    setTransformChipTruncated(label.scrollWidth > label.clientWidth)
  }, [transformLabel, modelLabel])

  return (
    <section
      aria-label={`${PRODUCT_NAME} dictation overlay`}
      data-overlay-interactive="true"
      data-overlay-pill={layout}
      data-overlay-phase={phase}
      data-session-id={sessionId}
      className="recording-pill absolute left-1/2 top-1/2 cursor-move overflow-visible rounded-[39px] border-[0.5px] border-[rgba(153,153,153,0.5)] bg-container-1 text-text-icon-5"
      onPointerDown={(event) => {
        const target = event.target as Element
        if (event.button === 0 && !target.closest('.no-drag')) {
          window.api.beginOverlayV2Drag(sessionId)
        }
      }}
      onPointerUp={() => window.api.endOverlayV2Drag(sessionId)}
      onPointerCancel={() => window.api.endOverlayV2Drag(sessionId)}
      style={{
        width: PILL[layout].width,
        height: PILL[layout].height,
        boxShadow:
          '0 4px 4px -4px rgba(7,41,73,.08), 0 12px 20px -16px rgba(7,41,73,.2), 0 16px 24px -16px rgba(7,41,73,.08)',
        opacity: exiting || !entered ? 0 : 1,
        transform: `translate(-50%, -50%) scale(${exiting || !entered ? 0.96 : 1})`,
        transition: `width ${MOTION.base}ms ${MOTION.easing}, height ${MOTION.base}ms ${MOTION.easing}, opacity ${MOTION.exit}ms ${MOTION.easing}, transform ${MOTION.exit}ms ${MOTION.easing}`
      }}
    >
      <div
        className="pointer-events-none absolute h-12 overflow-hidden"
        data-visualizer-mask="true"
        style={{
          left: collapsed ? COLLAPSED_PILL.visualizerX : EXPANDED_PILL.visualizerX,
          top: collapsed ? COLLAPSED_PILL.visualizerTop : 0,
          width: collapsed ? COLLAPSED_PILL.visualizerWidth : EXPANDED_PILL.visualizerWidth,
          opacity: hovered ? 0 : 1,
          transition: `left ${MOTION.base}ms ${MOTION.easing}, top ${MOTION.base}ms ${MOTION.easing}, width ${MOTION.base}ms ${MOTION.easing}, opacity 150ms ${MOTION.easing}`
        }}
      >
        <div
          className="absolute left-0 top-0 h-12 w-[182px]"
          data-live-canvas-layer="fixed-182x48"
          style={{
            transform: `translateX(${
              collapsed
                ? COLLAPSED_PILL.visualizerWidth / 2 - VISUALIZER_CANVAS.width / 2
                : EXPANDED_PILL.visualizerWidth - VISUALIZER_CANVAS.width
            }px)`,
            transition: `transform ${MOTION.base}ms ${MOTION.easing}`
          }}
        >
          {processing ? (
            <ProcessingLoader
              styleId={styleId}
              paletteId={paletteId}
              theme={theme}
              presentation={collapsed ? 'compact' : 'tape'}
              className="h-12 w-[182px]"
            />
          ) : (
            <LiveVisualizerLayer
              voiceFeaturesRef={voiceFeaturesRef}
              styleId={styleId}
              paletteId={paletteId}
              theme={theme}
              presentation={collapsed ? 'compact' : 'tape'}
            />
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="no-drag absolute top-3 h-6 w-6" style={{ left: EXPANDED_PILL.cancelX }}>
          <Tooltip label={`${RECORDING_ACTION_COPY.cancel.label} · ${cancelShortcut}`}>
            <button
              type="button"
              aria-label={RECORDING_ACTION_COPY.cancel.accessibleLabel}
              disabled={finalizing}
              className="flex h-6 w-6 items-center justify-center rounded-full text-text-icon-2 transition-colors duration-[120ms] hover:bg-secondary-1 disabled:cursor-default disabled:opacity-35"
              onClick={onCancel}
            >
              <IconX />
            </button>
          </Tooltip>
        </div>
      )}

      <div
        className="no-drag absolute h-6 w-6 transition-opacity duration-150"
        style={{
          left: collapsed ? 20 : EXPANDED_PILL.moreX,
          top: collapsed ? 8 : 12,
          opacity: hovered ? 1 : 0,
          pointerEvents: hovered ? 'auto' : 'none'
        }}
      >
        <Tooltip label="More options">
          <button
            type="button"
            aria-label="More options"
            data-overlay-menu-trigger="more"
            className="flex h-6 w-6 items-center justify-center rounded-full text-text-icon-2 hover:bg-secondary-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
            onClick={onMore}
          >
            <IconEllipsisVertical />
          </button>
        </Tooltip>
      </div>

      {!collapsed && transformsAvailable && (
        <div
          className="no-drag absolute top-3 h-6 transition-opacity duration-150"
          style={{
            left: EXPANDED_PILL.dropdownX,
            width: EXPANDED_PILL.dropdownWidth,
            opacity: hovered ? 1 : 0,
            pointerEvents: hovered ? 'auto' : 'none'
          }}
        >
          <MaybeTooltip label={transformTooltip} show={transformChipTruncated}>
            <button
              type="button"
              aria-label={`${TRANSFORMS_LABEL}: ${transformTooltip}`}
              data-overlay-menu-trigger="refinement"
              className={`flex h-6 min-w-0 max-w-[156px] items-center gap-1 rounded px-1.5 hover:bg-secondary-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5 ${modelLabel ? 'w-[156px]' : 'w-fit'}`}
              onClick={onRefinement}
            >
              <span
                ref={transformChipLabelRef}
                className={`min-w-0 truncate text-left text-[12px] font-medium leading-4 ${modelLabel ? 'flex-1' : 'flex-none'}`}
              >
                <span className="text-text-icon-4">{transformLabel}</span>
                {modelLabel && (
                  <>
                    {' '}
                    <span className="text-text-icon-3">({modelLabel})</span>
                  </>
                )}
              </span>
              <IconChevronDown className="flex-none text-text-icon-3" size={10} />
            </button>
          </MaybeTooltip>
        </div>
      )}

      {!collapsed && (
        <div
          className="pointer-events-none absolute top-0 flex h-12 items-center justify-center overflow-hidden text-[12px] font-medium tracking-[0.625px] text-text-icon-3"
          style={{ left: EXPANDED_PILL.timerX, width: EXPANDED_PILL.timerWidth }}
        >
          {startedAt ? (
            <RecordingTimer
              startedAt={startedAt}
              frozen={phase !== 'recording'}
              limitStage={limitStage}
            />
          ) : (
            <span className="tabular-nums">0:00</span>
          )}
        </div>
      )}

      {!collapsed && (
        <div className="no-drag absolute top-3 h-6 w-6" style={{ left: EXPANDED_PILL.reviewX }}>
          <Tooltip label={`${RECORDING_ACTION_COPY['stop-review'].label} · ${reviewShortcut}`}>
            <button
              type="button"
              aria-label={RECORDING_ACTION_COPY['stop-review'].accessibleLabel}
              disabled={phase !== 'recording'}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-overlay-review-button text-text-icon-4 transition-[opacity,background-color] duration-150 hover:bg-secondary-2 disabled:cursor-default disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
              onClick={onReview}
            >
              <IconSquareFilled size={12} />
            </button>
          </Tooltip>
        </div>
      )}

      {!collapsed && (
        <div className="no-drag absolute top-3 h-6 w-6" style={{ left: EXPANDED_PILL.insertX }}>
          <Tooltip label={`${RECORDING_ACTION_COPY['stop-insert'].label} · ${insertShortcut}`}>
            <button
              type="button"
              aria-label={RECORDING_ACTION_COPY['stop-insert'].accessibleLabel}
              disabled={phase !== 'recording'}
              className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-1 text-text-icon-1 transition-[opacity,transform,background-color] duration-150 hover:bg-primary-2 disabled:cursor-default disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
              onClick={onInsert}
            >
              <IconCheck />
            </button>
          </Tooltip>
        </div>
      )}

      <span className="sr-only" aria-live="polite">
        {processing ? 'Transcribing…' : 'Dictation in progress'}
      </span>
      {collapsed && hovered && <span className="sr-only">Collapsed controls visible</span>}
    </section>
  )
}

export default RecordingPill
