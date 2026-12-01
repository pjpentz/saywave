import { CSSProperties, FC, useEffect, useRef, useState } from 'react'
import { SLOT_COUNT } from './compactVisualizerCore'
import { getCompactLoader, getLoader, lastAudiblePhase } from './loaderCore'
import type { CompactLoaderSnap, LoaderEnv, LoaderRuntimeState } from './loaderCore'
import { TRANSITION_DURATION, getTransition } from './transitionCore'
import { claimVisualizerHandoff } from './visualizerHandoff'
import {
  CYCLE_RATE,
  CYCLE_START_PHASE,
  THEME_TOKENS,
  getPaletteVariant,
  timeCyclePhase
} from './visualizerCore'
import type { ThemeName, VisualizerPaletteId, VisualizerStyleId } from './visualizerCore'

// After a handoff, the palette drift pauses on the recording's closing hue for
// COLOR_HOLD seconds, then eases back up to full pace over COLOR_RAMP seconds.
// The hold must comfortably outlast a typical transcription/refinement pass —
// the loader proving it kept the take's color is the point of the handoff.
const COLOR_HOLD = 7
const COLOR_RAMP = 3.5

export interface ProcessingLoaderProps {
  /** The loader is themed after the selected visualizer style */
  styleId: VisualizerStyleId
  /** Colored with the same palette the visualizer is set up with */
  paletteId: VisualizerPaletteId
  /** Resolved theme — map a 'system' preference to 'light' | 'dark' before passing */
  theme: ThemeName
  /** The pill layout determines whether to render the compact or tape loader. */
  presentation: 'compact' | 'tape'
  className?: string
  style?: CSSProperties
  'aria-label'?: string
}

/**
 * ProcessingLoader: the style-matched replacement for the generic spinner.
 * Shown while a transcript is being processed or inserted. When the recording
 * visualizer left a fresh handoff snapshot, the loader opens with a morph
 * phase that carries the tape or compact meter's final frame into the loader's
 * steady state; otherwise it falls back to a gentle ease-in.
 */
const ProcessingLoader: FC<ProcessingLoaderProps> = ({
  styleId,
  paletteId,
  theme,
  presentation,
  className,
  style,
  'aria-label': ariaLabel = 'Processing'
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // A morphing loader is already visually continuous with the recording view,
  // so it skips the scale-in and starts fully entered.
  const [entered, setEntered] = useState(() => claimVisualizerHandoff(styleId) !== null)

  // The rAF loop reads these refs so palette/theme changes apply without restarting it
  const paletteRef = useRef(paletteId)
  paletteRef.current = paletteId
  const themeRef = useRef(theme)
  themeRef.current = theme

  // Ease the loader in instead of jump-cutting when there is nothing to morph from
  useEffect(() => {
    const id = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const draw = getLoader(styleId)
    const handoff = claimVisualizerHandoff(styleId)
    // Reduced motion keeps the fade-in handoff instead of the moving morph,
    // but still holds the take's color below.
    const morph = reducedMotion ? null : handoff
    const transition = morph ? getTransition(styleId) : null
    const runtime: LoaderRuntimeState = {}
    // Compact and expanded canvases share the same physical width in the pill,
    // so the caller's explicit presentation is the only reliable authority.
    const compactLoader = getCompactLoader(styleId)
    const compactSnap: CompactLoaderSnap = {
      frozenLevels:
        handoff?.runtime.compactLevels?.slice() ?? Array.from({ length: SLOT_COUNT }, () => 0),
      stopPhase: handoff ? timeCyclePhase(handoff.time) : 0,
      runtime: handoff?.runtime ?? {}
    }
    // Continue the visualizer's clock so palette drift and blink phases carry over
    let time = handoff ? handoff.time : 0
    let morphElapsed = 0

    // The hue to hold is the take's last *audible* moment, not the moment the
    // recording stopped: the palette clock keeps drifting through trailing
    // silence, and on the record-keeping Classic style all the
    // visible ink is colored by when words were spoken — anchoring on the stop
    // time can hold a hue the tape never showed. A time whose cycle phase
    // equals that moment's phase works as the anchor; every consumer reads
    // colorTime mod one cycle.
    // driftPhase re-adds CYCLE_START_PHASE, so subtract it here — the anchor
    // must reproduce the sample's absolute phase, not double the offset.
    const colorAnchor = handoff
      ? (lastAudiblePhase(handoff.history, handoff.time) - CYCLE_START_PHASE) / CYCLE_RATE
      : 0

    let w = 0
    let h = 0
    const fit = (): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const rect = canvas.getBoundingClientRect()
      canvas.width = Math.round(rect.width * dpr)
      canvas.height = Math.round(rect.height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      w = rect.width
      h = rect.height
    }
    fit()

    let raf = 0
    let last = performance.now()
    const loop = (now: number): void => {
      // Reduced motion keeps the same choreography at a gentler pace
      const dt = Math.min(0.05, (now - last) / 1000) * (reducedMotion ? 0.35 : 1)
      last = now
      time += dt
      // Hold the palette on the take's closing hue, then ease the drift back
      // in (quadratic ramp keeps the hue's velocity continuous). Motion stays
      // on `time` — only color stands still.
      let colorTime = time
      if (handoff) {
        const elapsed = time - handoff.time
        const held =
          elapsed < COLOR_HOLD
            ? 0
            : elapsed - COLOR_HOLD < COLOR_RAMP
              ? Math.pow(elapsed - COLOR_HOLD, 2) / (2 * COLOR_RAMP)
              : elapsed - COLOR_HOLD - COLOR_RAMP / 2
        colorTime = colorAnchor + held
      }
      if (w >= 24 && h >= 24) {
        ctx.clearRect(0, 0, w, h)
        const env: LoaderEnv = {
          time,
          colorTime,
          dt,
          palette: getPaletteVariant(paletteRef.current, themeRef.current),
          theme: THEME_TOKENS[themeRef.current],
          reducedMotion
        }
        // The collapsed window shows the style's compact loading design. With
        // a fresh handoff the frozen meter morphs into it; without one (style
        // switch, reduced motion) it renders directly in its settled state.
        if (presentation === 'compact') {
          const progress = morph ? Math.min(1, morphElapsed / TRANSITION_DURATION) : 1
          if (morph && morphElapsed <= TRANSITION_DURATION) morphElapsed += dt
          compactLoader(ctx, w, h, env, runtime, compactSnap, progress)
        } else if (morph && transition && morphElapsed <= TRANSITION_DURATION) {
          // Progress is read before advancing so the first frame is exactly
          // the tape's final frame and the last is the loader's steady state.
          // Passed linear — each transition applies its own easing.
          const progress = Math.min(1, morphElapsed / TRANSITION_DURATION)
          morphElapsed += dt
          transition(ctx, w, h, env, runtime, morph, progress)
        } else {
          draw(ctx, w, h, env, runtime)
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    const observer = new ResizeObserver(fit)
    observer.observe(canvas)

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [presentation, styleId])

  return (
    <div
      role="status"
      aria-label={ariaLabel}
      className={`flex items-center justify-center transition-[opacity,transform] duration-300 ease-out ${
        entered ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
      } ${className ?? ''}`}
      style={style}
    >
      <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />
    </div>
  )
}

export default ProcessingLoader
