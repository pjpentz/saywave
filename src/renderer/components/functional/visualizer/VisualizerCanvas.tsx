import { CSSProperties, FC, useEffect, useRef } from 'react'
import {
  DemoVoice,
  DrawEnv,
  SLOW_TAPE_RATE,
  StyleRuntimeState,
  TAPE_STEP,
  TAPE_SPEED,
  TapeHistory,
  THEME_TOKENS,
  ThemeName,
  VisualizerPaletteId,
  VisualizerStyleId,
  getPaletteVariant,
  getStyle
} from './visualizerCore'
import { storeVisualizerHandoff } from './visualizerHandoff'
import { drawCompactVisualizer } from './compactVisualizerCore'
import { SILENT_VOICE_FEATURES } from '@common/voiceFeatures'
import type { VoiceFeatures } from '@common/voiceFeatures'

// Ends 1.35s into the deterministic demo loop, where speech is active. This
// gives frozen thumbnails a representative shape instead of a quiet baseline.
const PREVIEW_PREFILL_STEPS = 1245

const createSeededRandom = (seedText: string): (() => number) => {
  let state = 2166136261
  for (let i = 0; i < seedText.length; i++) {
    state = Math.imul(state ^ seedText.charCodeAt(i), 16777619) >>> 0
  }
  return (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

export interface VisualizerCanvasProps {
  /** Live audio level 0-100. Ignored in preview mode. */
  level?: number
  /**
   * Preferred live-level source: a mutable ref updated per animation frame.
   * Reading a ref keeps the 60Hz audio meter from re-rendering React at all;
   * takes precedence over `level` when provided.
   */
  levelRef?: { current: number }
  /** Preferred semantic voice source for live recording visualizers. */
  voiceFeaturesRef?: { current: VoiceFeatures }
  /** Which approved style to render */
  styleId: VisualizerStyleId
  /** Which approved palette to color with */
  paletteId: VisualizerPaletteId
  /** Resolved theme — map a 'system' preference to 'light' | 'dark' before passing */
  theme: ThemeName
  /**
   * Render the canned looping demo voice instead of live audio. Used for the
   * style-picker thumbnails so previews stay alive while the user is silent.
   */
  preview?: boolean
  /** Animate a preview thumbnail; inactive previews retain their latest frame. */
  animatePreview?: boolean
  /** Multiplier on elapsed time; values below 1 slow the simulated tape. */
  speed?: number
  /** Expanded history tape or the collapsed, stationary amplitude meter. */
  presentation?: 'tape' | 'compact'
  className?: string
  style?: CSSProperties
  'aria-label'?: string
}

/**
 * VisualizerCanvas: canvas-2D recording visualizer driven by semantic voice
 * features. Owns its animation loop, amplitude history, DPR fitting, and
 * per-instance style state.
 */
const VisualizerCanvas: FC<VisualizerCanvasProps> = ({
  level = 0,
  levelRef: externalLevelRef,
  voiceFeaturesRef: externalVoiceFeaturesRef,
  styleId,
  paletteId,
  theme,
  preview = false,
  animatePreview = true,
  speed = 1,
  presentation = 'tape',
  className,
  style,
  'aria-label': ariaLabel
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const startAnimationRef = useRef<(() => void) | null>(null)
  const redrawFrameRef = useRef<(() => void) | null>(null)

  // The rAF loop reads these refs so prop changes apply without restarting it
  const levelRef = useRef(level)
  levelRef.current = externalLevelRef ? externalLevelRef.current : level
  const externalLevelRefRef = useRef(externalLevelRef)
  externalLevelRefRef.current = externalLevelRef
  const externalVoiceFeaturesRefRef = useRef(externalVoiceFeaturesRef)
  externalVoiceFeaturesRefRef.current = externalVoiceFeaturesRef
  const styleRef = useRef(styleId)
  styleRef.current = styleId
  const paletteRef = useRef(paletteId)
  paletteRef.current = paletteId
  const themeRef = useRef(theme)
  themeRef.current = theme
  const animatePreviewRef = useRef(animatePreview)
  animatePreviewRef.current = animatePreview
  const speedRef = useRef(speed)
  speedRef.current = speed
  const presentationRef = useRef(presentation)
  presentationRef.current = presentation

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const random = preview ? createSeededRandom(styleId) : Math.random
    const history = new TapeHistory(random)
    const slowHistory = new TapeHistory(random)
    const runtime: StyleRuntimeState = {}
    const demo = preview ? new DemoVoice() : null
    let time = 0
    let lastVoice: VoiceFeatures = { ...SILENT_VOICE_FEATURES }
    let compactMix = presentationRef.current === 'compact' ? 1 : 0
    let tapeLayer: HTMLCanvasElement | null = null
    let tapeCtx: CanvasRenderingContext2D | null = null
    let dpr = 1

    const fitTapeLayer = (): void => {
      if (!tapeLayer || !tapeCtx) return
      tapeLayer.width = canvas.width
      tapeLayer.height = canvas.height
      tapeCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    // Expanded canvases and appearance previews never allocate the extra
    // layer; it exists only while the compact/tape crossfade needs it.
    const ensureTapeLayer = (): CanvasRenderingContext2D | null => {
      if (tapeCtx) return tapeCtx
      tapeLayer = document.createElement('canvas')
      tapeCtx = tapeLayer.getContext('2d')
      fitTapeLayer()
      return tapeCtx
    }

    // Each style reads the slow history at its own pace (Classic runs a touch
    // slower than the shared slow rate); one style per canvas lifetime, so a
    // single slow history advancing at that style's rate is sufficient.
    const historyRate = getStyle(styleId).historyRate ?? SLOW_TAPE_RATE

    // Prefill previews so they open showing the visualizer instead of ramping
    // up from an empty tape or a silent compact meter.
    if (demo) {
      for (let i = 0; i < PREVIEW_PREFILL_STEPS; i++) {
        time += TAPE_STEP
        const demoVoice = demo.advance(TAPE_STEP)
        history.advance(demoVoice, TAPE_STEP, time)
        slowHistory.advance(demoVoice, TAPE_STEP * historyRate, time)
      }
    }

    let w = 0
    let h = 0
    const fit = (): void => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      const rect = canvas.getBoundingClientRect()
      canvas.width = Math.round(rect.width * dpr)
      canvas.height = Math.round(rect.height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      fitTapeLayer()
      w = rect.width
      h = rect.height
    }
    fit()

    const drawFrame = (dt: number): void => {
      time += dt
      const liveLevel = externalLevelRefRef.current?.current ?? levelRef.current
      const fallbackLevel = Math.max(0, Math.min(1, liveLevel / 100))
      const voice = demo
        ? demo.advance(dt)
        : (externalVoiceFeaturesRefRef.current?.current ?? {
            ...SILENT_VOICE_FEATURES,
            level: fallbackLevel,
            peak: fallbackLevel,
            speechActive: fallbackLevel >= 0.045
          })
      lastVoice = voice
      history.advance(voice, dt, time)
      slowHistory.advance(voice, dt * historyRate, time)
      const compactTarget = presentationRef.current === 'compact' ? 1 : 0
      if (reducedMotion) {
        compactMix = compactTarget
      } else {
        const followSeconds = compactTarget > compactMix ? 0.075 : 0.095
        compactMix +=
          (compactTarget - compactMix) * (1 - Math.exp(-Math.max(0, dt) / followSeconds))
        if (Math.abs(compactTarget - compactMix) < 0.002) compactMix = compactTarget
      }
      if (w >= 40) {
        ctx.clearRect(0, 0, w, h)
        const visualizerStyle = getStyle(styleRef.current)
        const env: DrawEnv = {
          history: visualizerStyle.tapeRate === 1 ? history : slowHistory,
          voice,
          time,
          dt,
          tapeSpeed: TAPE_SPEED * visualizerStyle.tapeRate,
          isPreview: preview,
          random,
          palette: getPaletteVariant(paletteRef.current, themeRef.current),
          theme: THEME_TOKENS[themeRef.current],
          reducedMotion
        }
        if (compactMix <= 0.001) {
          visualizerStyle.draw(ctx, w, h, env, runtime)
        } else {
          const layerCtx = ensureTapeLayer()
          layerCtx?.clearRect(0, 0, w, h)
          if (layerCtx) visualizerStyle.draw(layerCtx, w, h, env, runtime)
          if (compactMix < 0.999 && tapeLayer) {
            ctx.save()
            ctx.globalAlpha = 1 - compactMix
            ctx.drawImage(tapeLayer, 0, 0, w, h)
            ctx.restore()
          }
          ctx.save()
          ctx.globalAlpha = compactMix
          drawCompactVisualizer(ctx, w, h, env, runtime, styleRef.current)
          ctx.restore()
        }
      }
    }

    let raf = 0
    let last = performance.now()
    // Preview playback speed 0..1. Hover-off eases this toward 0 so thumbnails
    // coast to a stop like friction instead of freezing mid-frame; hover-on
    // ramps back up quickly. Non-preview canvases always run at full speed.
    let previewSpeed = 1
    const loop = (now: number): void => {
      raf = 0
      const dtRaw = Math.min(0.05, (now - last) / 1000)
      last = now
      let dt = dtRaw
      if (preview) {
        const target = animatePreviewRef.current ? 1 : 0
        const rate = target > previewSpeed ? 9 : 3.4
        previewSpeed += (target - previewSpeed) * Math.min(1, dtRaw * rate)
        if (target === 0 && previewSpeed < 0.02) {
          previewSpeed = 0
          return
        }
        dt = dtRaw * previewSpeed
      }
      drawFrame(dt * speedRef.current)
      raf = requestAnimationFrame(loop)
    }
    const startAnimation = (): void => {
      if (preview && !animatePreviewRef.current) return
      // A hover landing in the demo loop's faint stretch or silent tail
      // would show next to nothing until the next loop. Skip ahead to the
      // loop's loud opening — advancing the tape with it, like the prefill —
      // so the preview answers instantly. Compact meters carry no visible
      // record, so they always resume on a burst; the expanded tape only
      // skips silence to keep its scrolled record from visibly jumping.
      // This phase correction runs before the raf guard: a re-hover during
      // the ~1.1s hover-off coast still has a frame scheduled, and must
      // still open on a burst rather than wherever the loop was left.
      if (demo) {
        const gap = demo.secondsUntilNextBurst(presentationRef.current === 'compact' ? 1 : 2.4)
        for (let skipped = 0; skipped < gap; skipped += TAPE_STEP) {
          time += TAPE_STEP
          const demoVoice = demo.advance(TAPE_STEP)
          history.advance(demoVoice, TAPE_STEP, time)
          slowHistory.advance(demoVoice, TAPE_STEP * historyRate, time)
        }
      }
      if (raf !== 0) return
      last = performance.now()
      raf = requestAnimationFrame(loop)
    }
    const redrawFrame = (): void => drawFrame(0)
    startAnimationRef.current = startAnimation
    redrawFrameRef.current = redrawFrame

    if (!preview || animatePreviewRef.current) {
      startAnimation()
    } else {
      redrawFrame()
    }

    const observer = new ResizeObserver(() => {
      fit()
      if (preview && !animatePreviewRef.current) redrawFrame()
    })
    observer.observe(canvas)

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      if (startAnimationRef.current === startAnimation) startAnimationRef.current = null
      if (redrawFrameRef.current === redrawFrame) redrawFrameRef.current = null
      // Leave a parting snapshot so ProcessingLoader can morph the loading
      // state out of this exact frame instead of jump-cutting to it.
      if (!preview) {
        storeVisualizerHandoff({
          styleId,
          history: getStyle(styleId).tapeRate === 1 ? history : slowHistory,
          runtime,
          time,
          voice: lastVoice,
          w,
          h,
          compactMix,
          capturedAt: performance.now()
        })
      }
    }
  }, [preview, styleId])

  // Hovering resumes the existing timeline. Hover-off is handled inside the
  // running loop, which decelerates to a stop without clearing the canvas.
  useEffect(() => {
    if (animatePreview) startAnimationRef.current?.()
  }, [animatePreview])

  // Recolor a paused preview in place when selection or theme changes instead
  // of rebuilding its deterministic history and jumping back to frame one.
  useEffect(() => {
    redrawFrameRef.current?.()
  }, [paletteId, presentation, theme])

  return (
    <canvas ref={canvasRef} className={className} style={style} aria-label={ariaLabel} role="img" />
  )
}

export default VisualizerCanvas
