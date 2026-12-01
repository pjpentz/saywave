// loaderCore.ts
// Style-matched processing loaders: each retained visualizer has a companion
// loading animation built from the same visual vocabulary.
// Rendered through ProcessingLoader — do not re-derive the drawing math elsewhere.

import {
  BAR_WIDTH,
  BRAID_COMPACT_SPAN,
  BRAID_PHASE_STEP,
  BRAID_STRANDS,
  SLOT_COUNT,
  SLOT_SPAN,
  WAVE_WIDTH,
  CYCLE_RATE,
  CYCLE_START_PHASE,
  CLASSIC_BAR_WIDTH,
  CLASSIC_SILENCE_LEVEL,
  CLASSIC_TAPE_SPAN,
  PIX_CHARS,
  TAPE_PAD,
  braidCompactStrandPoints,
  braidDuoColor,
  braidStrandColor,
  drawBraidCompactWeave,
  drawStitchesCompactWeave,
  stitchesCompactDots,
  clamp01,
  cycleColor,
  easeInOutCubic,
  jitter,
  lerp,
  mix,
  rgba,
  timeCyclePhase
} from './visualizerCore'
import type {
  BraidStrandPoint,
  PaletteVariant,
  RGB,
  StyleRuntimeState,
  TapeHistory,
  ThemeTokens,
  VisualizerStyleId
} from './visualizerCore'

export interface LoaderEnv {
  /** Monotonic time in seconds; already slowed by the caller for reduced motion */
  time: number
  /**
   * The clock driving palette drift, split from `time` so motion keeps running
   * while hue can stand still. After a handoff, ProcessingLoader holds this at
   * the recording's last audible moment for several seconds — keeping the
   * loader the color the take's closing words were drawn in — then eases it
   * back up to real pace. Equals `time` when there was no handoff.
   */
  colorTime: number
  /** Seconds since last frame, clamped and reduced-motion-scaled by the caller */
  dt: number
  palette: PaletteVariant
  theme: ThemeTokens
  reducedMotion: boolean
}

/** One Classic loader bar, captured from the take's closing stretch. */
export interface ClassicSeedBar {
  /** Normalized closing amplitude 0..1 — shapes both height and ink weight */
  amp: number
  /** Hot-accent blend the tape drew this sample with (loud/onset ink) */
  accent: number
  /** The tape printed this bar as a sparse in-cycle contrast mark */
  pop: boolean
  /** The tape printed this bar in the palette's secondary color */
  secondary: boolean
  /** Palette offset from the held anchor phase — the bar's exact recorded hue during the hold */
  phaseOffset: number
}

/** Per-canvas mutable state for the retained loader animations. */
export interface LoaderRuntimeState {
  /**
   * Clock anchor for the Stitches ribbon crest, set on the first frame after
   * the handoff. Anchoring the crest cycle (not the whole clock — the
   * breathing weave stays continuous) means processing always opens with a
   * ripple easing in rather than mid-breath.
   */
  stitchRibbonStart?: number
  /**
   * Pixel parade seed, set by the Pixel morph when the take ended with a
   * guest character still on the tape: the parade opens on that same
   * character — already resolved, no fade-in for its first window — and
   * cycles onward from it. Unset, the parade runs its default clock.
   */
  pixParadeStart?: number
  pixParadeFirst?: number
}

export type LoaderDraw = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  env: LoaderEnv,
  state: LoaderRuntimeState
) => void

/** Slow palette drift shared by every loader, matching the tape's color cycle */
export const driftPhase = (time: number, offset: number): number =>
  (((time * CYCLE_RATE + CYCLE_START_PHASE + offset) % 1) + 1) % 1

/** Speech level below which a tape sample reads as silence (Classic's dotted-timeline cutoff). */
export const AUDIBLE_SAMPLE_LEVEL = CLASSIC_SILENCE_LEVEL

/**
 * The palette phase of the take's last audible moment — the hue the loader
 * holds after a handoff. Trailing silence keeps the palette clock running, so
 * the phase at stop time can be a hue the tape never showed; it is only the
 * fallback for an entirely silent take.
 */
export const lastAudiblePhase = (history: TapeHistory, fallbackTime: number): number => {
  for (let k = 0; k < history.length; k++) {
    const smp = history.at(k)
    if (smp && smp.v >= AUDIBLE_SAMPLE_LEVEL) return smp.phase
  }
  return timeCyclePhase(fallbackTime)
}

/**
 * The Classic loader "speaks": the bars cycle through a handful of forms —
 * the take's own closing shape first, then variations rebuilt from the same
 * recorded amplitudes — each new form articulated with a fast, syllable-like
 * attack that sweeps across the cluster. Shared with the morph so its landing
 * frame is exactly the loader's.
 */
export const CLASSIC_FORM_PERIOD = 0.8
const CLASSIC_FORM_COUNT = 4
/** Seconds per pass of the loading shimmer that sweeps the cluster */
export const CLASSIC_SWEEP_PERIOD = 1.1

const classicFormAmp = (seeds: ClassicSeedBar[], k: number, i: number): number => {
  const kk = ((k % CLASSIC_FORM_COUNT) + CLASSIC_FORM_COUNT) % CLASSIC_FORM_COUNT
  // Form 0 is the take itself; later forms rotate and reshuffle the same
  // recorded amplitudes — new words spoken with the same voice
  if (kk === 0) return seeds[i]?.amp ?? 0.4
  const rotated = seeds[(i + kk * 3) % seeds.length]?.amp ?? 0.4
  return Math.min(1, Math.max(0.22, rotated * 0.6 + jitter(i * 7 + kk * 31) * 0.5))
}

/**
 * Per-bar pulse of the Classic speaking cadence: the bar eases between
 * consecutive forms on a shared clock, staggered per bar so each new form
 * articulates left-to-right across the cluster (also used by the collapsed
 * Speak-forms talking meter). Velocity peaks mid-transition and only grazes
 * zero at the instant a form completes — the cluster is always mid-utterance.
 */
export function classicLoaderBarPulse(
  seeds: ClassicSeedBar[],
  i: number,
  time: number
): { amp: number; glow: number } {
  const uu = time / CLASSIC_FORM_PERIOD - i * 0.045
  const k = Math.floor(uu)
  const frac = uu - k
  const blend = 0.5 - 0.5 * Math.cos(Math.PI * frac)
  const from = classicFormAmp(seeds, k, i)
  const amp = from + (classicFormAmp(seeds, k + 1, i) - from) * blend
  const shimmer = 1 + 0.07 * Math.sin(time * 3.1 + i * 1.3)
  // The loading signal: a steady shimmer sweeps the cluster left to right on
  // its own metronomic clock — the universal "working" cue — brightening and
  // slightly lifting bars as it passes, while the forms keep speaking under it
  const bars = seeds.length
  const sweepPos = ((time / CLASSIC_SWEEP_PERIOD) % 1) * (bars + 2.4) - 1.2
  const glow = Math.pow(Math.max(0, 1 - Math.abs(i - sweepPos) / 2.1), 1.6)
  return { amp: amp * shimmer * (1 + glow * 0.18), glow }
}

// ─── Collapsed loading ──────────────────────────────────────────────────────
// The 32px window is too small to crossfade a full-size loader into, so every
// style that has a collapsed loading design draws its own: the frozen meter
// fades out while the small design settles in, and at t = 1 the frame IS the
// steady loading visual. Source-side math mirrors compactVisualizerCore.

/**
 * The compact meter's closing frame, handed over when recording stops. It is
 * the source every collapsed loading design dissolves out of, so the window
 * never jump-cuts from the meter to the loader.
 */
export interface CompactLoaderSnap {
  /** The compact meter's 7 slot levels frozen at stop (zeros when no handoff). */
  frozenLevels: number[]
  /** Palette cycle phase at the moment the recording stopped. */
  stopPhase: number
  /** The recording style runtime at capture (frozen source for morphs). */
  runtime: StyleRuntimeState
}

export type CompactLoaderDraw = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  env: LoaderEnv,
  state: LoaderRuntimeState,
  snap: CompactLoaderSnap,
  /**
   * Linear settle time 0..1 — 0 is the frozen meter, 1 the steady loading
   * design, held at 1 afterward. Each design eases it itself so per-slot
   * staggers can lead or trail the overall handover.
   */
  t: number
) => void

/** A frozen compact slot reads as "speaking" above this level, like the meter. */
const COMPACT_ACTIVE_LEVEL = 0.025

/** Corner radius for the collapsed Classic marks — full capsule ends, as the meter drew them. */
const COMPACT_BAR_RADIUS = BAR_WIDTH / 2

/** Left edge of the collapsed meter's mark row (bar styles) */
const compactBarsLeft = (cx: number): number => cx - WAVE_WIDTH / 2

/** One frozen Classic meter bar — height, recorded ink, and alpha at stop. */
interface CompactFrozenBar {
  height: number
  col: RGB
  alpha: number
}

const classicFrozenBar = (
  env: LoaderEnv,
  h: number,
  snap: CompactLoaderSnap,
  i: number
): CompactFrozenBar => {
  const level = snap.frozenLevels[i] ?? 0
  const active = level > COMPACT_ACTIVE_LEVEL
  return {
    height: active ? Math.max(3, level * h * 0.38) : 1.8,
    col: active ? cycleColor(env.palette, snap.stopPhase + (i - 3) * 0.012) : env.theme.faint,
    alpha: active ? 0.5 + level * 0.5 : 0.28
  }
}

// ─── Stitches ribbon (shared crest cycle) ───────────────────────────────────
// The seams themselves at rest: a quiet full-width dotted band a traveling
// crest opens as it passes. One ripple at two scales — the crest crosses each
// window at the same fraction-of-width-per-second, with a hint of ease at the
// ends and no beat between passes — the crest's travel stays inside the
// window's visible influence, so a new pass begins the moment one ends. The
// crossing pace itself is unchanged.
export const STITCH_RIBBON_PERIOD = 2.35
const STITCH_RIBBON_SWEEP = 1
const STITCH_RIBBON_EASE = 0.35
const STITCH_RIBBON_STEP = 8
const STITCH_RIBBON_CREST_RADIUS = 35

/** Eased 0..1 crest travel for the anchored crest clock. */
const ribbonCrest01 = (crestTime: number): number => {
  const cyc = (((crestTime / STITCH_RIBBON_PERIOD) % 1) + 1) % 1
  const u = clamp01(cyc / STITCH_RIBBON_SWEEP)
  return u + (easeInOutCubic(u) - u) * STITCH_RIBBON_EASE
}

export interface StitchRibbonDot {
  x: number
  y: number
  r: number
  alpha: number
}

/** One strand's ribbon stitches at expanded scale — exported for the morph. */
export const stitchRibbonDots = (
  w: number,
  h: number,
  time: number,
  crestTime: number,
  strand: number
): StitchRibbonDot[] => {
  const mid = h / 2
  const span = w - TAPE_PAD * 2
  const n = Math.floor(span / STITCH_RIBBON_STEP)
  const left = TAPE_PAD + (span - n * STITCH_RIBBON_STEP) / 2
  const crest =
    ribbonCrest01(crestTime) * (span + STITCH_RIBBON_CREST_RADIUS * 2) - STITCH_RIBBON_CREST_RADIUS
  const dots: StitchRibbonDot[] = []
  for (let i = 0; i <= n; i++) {
    const x = left + i * STITCH_RIBBON_STEP
    const breath = 0.55 + 0.45 * Math.sin(time * 2.2 - (x - TAPE_PAD) * 0.05)
    const g = Math.max(0, 1 - Math.abs(x - TAPE_PAD - crest) / STITCH_RIBBON_CREST_RADIUS) ** 1.5
    const amplitude = Math.max(0.7, 1.6 * breath + g * 6)
    dots.push({
      x,
      // Spatial twist matches the talking tape's (0.42 rad per 4px sample),
      // so the resting ribbon crosses at the same cadence the stitching does.
      y: mid + Math.sin((x - TAPE_PAD) * 0.105 + strand * 2.094 + time * 1.9) * amplitude,
      r: 1.15 + g * 0.45,
      alpha: 0.55 + g * 0.4
    })
  }
  return dots
}

/** One strand's ribbon stitches in the 32px window — one dot per slot, the
 * strands resting as a tight band that only the (taller) crest opens. */
export const stitchRibbonCompactDots = (
  cx: number,
  h: number,
  time: number,
  crestTime: number,
  strand: number
): StitchRibbonDot[] => {
  const mid = h / 2
  const left = cx - ((SLOT_COUNT - 1) / 2) * SLOT_SPAN
  const crest = ribbonCrest01(crestTime) * 8.5 - 1.25
  const dots: StitchRibbonDot[] = []
  for (let position = 0; position < SLOT_COUNT; position++) {
    const breath = 0.55 + 0.45 * Math.sin(time * 2.6 - position * 0.5)
    const g = Math.max(0, 1 - Math.abs(position - crest) / 1.6) ** 1.5
    const amplitude = Math.max(0.7, 0.9 * breath + g * 7.4)
    dots.push({
      x: left + position * SLOT_SPAN,
      y: mid + Math.sin(position * 1.22 + strand * 2.094 + time * 1.9) * amplitude,
      r: 0.85 + g * 0.6,
      alpha: 0.55 + g * 0.4
    })
  }
  return dots
}

/** Cell geometry of the Pixel style's LED grid — one lit block per cell. */
const PIX_PITCH = 4
const PIX_BLOCK = 2
const PIX_ROW_PITCH = 3
/** Left edge of a `cols`-wide pixel grid centered on cx */
const pixGridLeft = (cx: number, cols: number): number =>
  cx - ((cols - 1) * PIX_PITCH + PIX_BLOCK) / 2

/** The frozen Pixel LED meter fading out. */
const pixFrozenFade = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  env: LoaderEnv,
  snap: CompactLoaderSnap,
  fade: number
): void => {
  if (fade <= 0.01) return
  const left = pixGridLeft(w / 2, SLOT_COUNT)
  const mid = h / 2
  for (let i = 0; i < SLOT_COUNT; i++) {
    const level = snap.frozenLevels[i] ?? 0
    const blocks = Math.min(3, Math.round(level * 4.5))
    for (let b = -blocks; b <= blocks; b++) {
      ctx.fillStyle = rgba(
        cycleColor(env.palette, snap.stopPhase + i * 0.02),
        (0.92 - Math.abs(b) * 0.14) * fade
      )
      ctx.fillRect(left + i * PIX_PITCH, mid + b * PIX_ROW_PITCH - 1, PIX_BLOCK, PIX_BLOCK)
    }
  }
}

/**
 * Classic (collapsed) → the quiet tape scanner: the meter's bars settle onto
 * the tape's dotted silence timeline and a sweep wakes each dot with palette
 * ink as it passes. The most minimal read of "held, still working".
 */
const compactClassicScanner: CompactLoaderDraw = (ctx, w, h, env, _state, snap, t) => {
  const cx = w / 2
  const mid = h / 2
  const left = compactBarsLeft(cx)
  const sweep = ((env.time / CLASSIC_SWEEP_PERIOD) % 1) * (SLOT_COUNT + 2.4) - 1.2
  for (let i = 0; i < SLOT_COUNT; i++) {
    // The middle slots hand over last, so the settle reads as the row calming
    // outward-in rather than every bar dropping at once
    const settle = easeInOutCubic(clamp01(t * 1.6 - (3 - Math.abs(i - 3)) * 0.1))
    const glow = Math.pow(Math.max(0, 1 - Math.abs(i - sweep) / 2.1), 1.6)
    const src = classicFrozenBar(env, h, snap, i)
    const inkCol = cycleColor(env.palette, driftPhase(env.colorTime, (i - 3) * 0.012))
    const tgtCol = mix(env.theme.faint, inkCol, glow)
    const bh = lerp(src.height, 1.8 + glow * 6.5, settle)
    ctx.fillStyle = rgba(mix(src.col, tgtCol, settle), lerp(src.alpha, 0.28 + glow * 0.62, settle))
    ctx.beginPath()
    ctx.roundRect(left + i * SLOT_SPAN, mid - bh / 2, BAR_WIDTH, bh, COMPACT_BAR_RADIUS)
    ctx.fill()
  }
}

export const BRAID_EXPANDED_SPAN = 10

/**
 * Stitches (collapsed) → the ribbon: the meter's dots ease onto the resting
 * band per slot (same x positions, same strand colors), then the anchored
 * crest ripples through. Progress 0 is the live meter's exact frame.
 */
const compactStitchRibbon: CompactLoaderDraw = (ctx, w, h, env, state, snap, t) => {
  const cx = w / 2
  if (t <= 0) {
    drawStitchesCompactWeave(ctx, cx, h, snap.frozenLevels, env.palette, env.time)
    return
  }
  const start = (state.stitchRibbonStart ??= env.time)
  const p = easeInOutCubic(clamp01(t))
  for (let strand = 0; strand < 3; strand++) {
    const col = braidStrandColor(env.palette, strand)
    const ribbon = stitchRibbonCompactDots(cx, h, env.time, env.time - start, strand)
    const meter = p < 1 ? stitchesCompactDots(cx, h, snap.frozenLevels, strand, env.time) : null
    for (let i = 0; i < ribbon.length; i++) {
      const target = ribbon[i]
      const source = meter?.[i] ?? target
      ctx.fillStyle = rgba(col, lerp(source.alpha, target.alpha, p))
      ctx.beginPath()
      ctx.arc(target.x, lerp(source.y, target.y, p), lerp(source.r, target.r, p), 0, 7)
      ctx.fill()
    }
  }
}

/** The collapsed Braid loader's target weave at a slot-unit position. */
const compactBraidTargetY = (
  position: number,
  mid: number,
  strand: number,
  time: number
): number => {
  const crest = ((time / 1.5) % 1) * 8 - 1
  const breath = 0.55 + 0.45 * Math.sin(time * 2.6 - position * 0.5)
  const crestGain = Math.max(0, 1 - Math.abs(position - crest) / 1.6) ** 1.5
  // The crest is additive and breath-independent: riding it on the breath
  // let low-breath passes all but vanish, so the left-to-right "working"
  // cue kept dropping out of the collapsed window. Its height opens the
  // two strands into a clear traveling diamond in the 32px window.
  const amplitude = Math.max(0.7, 1.25 * breath + crestGain * 6.4)
  return mid + Math.sin(position * 1.22 + strand * BRAID_PHASE_STEP + time * 1.9) * amplitude
}

/**
 * Densely sample the meter's midpoint-smoothed chain (the exact curve
 * strokeBraidPath draws): pts[0] → mid(1,2) with control pts[1], then
 * mid(q-1,q) → mid(q,q+1) with control pts[q], closing straight onto the
 * last vertex. Sampling this chain — not the underlying sine — is what lets
 * the morph blend away from the meter's true drawn curve without a seam.
 */
const sampleBraidChain = (pts: BraidStrandPoint[], steps: number): BraidStrandPoint[] => {
  const out: BraidStrandPoint[] = [{ x: pts[0].x, y: pts[0].y }]
  let start = pts[0]
  for (let q = 1; q < pts.length - 1; q++) {
    const ctrl = pts[q]
    const end = {
      x: (pts[q].x + pts[q + 1].x) / 2,
      y: (pts[q].y + pts[q + 1].y) / 2
    }
    for (let s = 1; s <= steps; s++) {
      const tt = s / steps
      const a = 1 - tt
      out.push({
        x: a * a * start.x + 2 * a * tt * ctrl.x + tt * tt * end.x,
        y: a * a * start.y + 2 * a * tt * ctrl.y + tt * tt * end.y
      })
    }
    start = end
  }
  out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y })
  return out
}

/** Compact Braid keeps the same breathing weave, proportioned to the pill. */
const compactBraidBreathe: CompactLoaderDraw = (ctx, w, h, env, _state, snap, t) => {
  const cx = w / 2
  const mid = h / 2
  // Progress 0 must be the live meter's exact final frame — same shared
  // drawing, so the handoff cannot jump-cut in geometry, color, or alpha.
  if (t <= 0) {
    drawBraidCompactWeave(ctx, cx, h, snap.frozenLevels, env.palette, env.time)
    return
  }
  const p = easeInOutCubic(clamp01(t))
  const left = cx - ((SLOT_COUNT - 1) / 2) * BRAID_COMPACT_SPAN
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.25
  for (let strand = 0; strand < BRAID_STRANDS; strand++) {
    ctx.strokeStyle = rgba(braidDuoColor(env.palette, strand), lerp(0.82, 0.85, p))
    ctx.beginPath()
    if (p >= 1) {
      for (let q = 0; q <= 24; q++) {
        const position = q / 4
        const x = left + position * BRAID_COMPACT_SPAN
        const y = compactBraidTargetY(position, mid, strand, env.time)
        if (q === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    } else {
      const chain = sampleBraidChain(
        braidCompactStrandPoints(cx, h, snap.frozenLevels, strand, env.time),
        5
      )
      for (let q = 0; q < chain.length; q++) {
        const { x, y: sourceY } = chain[q]
        const position = (x - left) / BRAID_COMPACT_SPAN
        const y = lerp(sourceY, compactBraidTargetY(position, mid, strand, env.time), p)
        if (q === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
    }
    ctx.stroke()
  }
}

/**
 * The guest parade both Pixel loaders draw: over a dim LED grid, the four
 * pixel characters take turns resolving in, dancing the stepped side-step
 * with blinking pop eyes, then dissolving into the next. Identical at both
 * window sizes — only the grid behind them grows.
 */
const PIX_PARADE_PERIOD = 2.6
const PIX_PARADE_FADE = 0.25
const PIX_PARADE_BEAT = 0.35
const PIX_SIDE_STEP = [0, 2, 0, -2] as const

/** One resolved frame of the parade guest — where it is and how it looks. */
export interface PixParadeFrame {
  sprite: (typeof PIX_CHARS)[number]
  /** Left edge of the sprite's 7-column grid (side-step dance included) */
  gx: number
  /** Resolve/dissolve envelope 0..1 */
  m: number
  /** Whether the pop-accent eyes are lit on this dance beat */
  eyesOn: boolean
}

/**
 * The parade guest's current sprite, position, and envelope. Exported so the
 * Pixel morph can slide an adopted take character onto the exact cells the
 * loader will draw next. A seeded state (pixParadeStart/pixParadeFirst) makes
 * the parade open on the adopted character with its first fade-in skipped —
 * it is already fully visible when it arrives from the tape.
 */
export const pixParadeGuestFrame = (
  env: LoaderEnv,
  cx: number,
  state?: LoaderRuntimeState
): PixParadeFrame => {
  const start = state?.pixParadeStart ?? 0
  const first = state?.pixParadeFirst ?? 0
  const u = Math.max(0, env.time - start) % (PIX_PARADE_PERIOD * PIX_CHARS.length)
  const gi = Math.floor(u / PIX_PARADE_PERIOD)
  const local = u - gi * PIX_PARADE_PERIOD
  const adoptedOpening = state?.pixParadeStart !== undefined && env.time - start < PIX_PARADE_PERIOD
  // Guests resolve and dissolve rather than cutting, so the booth never blinks
  const m = clamp01(
    Math.min(
      adoptedOpening ? 1 : local / PIX_PARADE_FADE,
      (PIX_PARADE_PERIOD - local) / PIX_PARADE_FADE,
      1
    )
  )
  const beat = Math.floor(env.time / PIX_PARADE_BEAT)
  const sprite = PIX_CHARS[(first + gi) % PIX_CHARS.length]
  return {
    sprite,
    gx: pixGridLeft(cx, SLOT_COUNT) + PIX_SIDE_STEP[beat % PIX_SIDE_STEP.length],
    m,
    // Eyes blink on the first half of each side-step, in time with the dance
    eyesOn: !!sprite.pop && beat % 4 < 2
  }
}

/**
 * The parade's dancing guest alone (no grid) — exported so the Pixel morph
 * can resolve the guest over its own settling record without double-drawing
 * the idle matrix underneath.
 */
export const drawPixParadeGuest = (
  ctx: CanvasRenderingContext2D,
  env: LoaderEnv,
  cx: number,
  mid: number,
  alphaScale: number,
  state?: LoaderRuntimeState
): void => {
  const { sprite, gx, m, eyesOn } = pixParadeGuestFrame(env, cx, state)
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      if (sprite.rows[r][c] !== 'X') continue
      const col = sprite.popAll
        ? (env.palette.pop ?? env.theme.ink)
        : mix(cycleColor(env.palette, driftPhase(env.colorTime, c * 0.02)), env.theme.ink, 0.35)
      ctx.fillStyle = rgba(col, 0.84 * m * alphaScale)
      ctx.fillRect(gx + c * PIX_PITCH, mid + (r - 3) * PIX_ROW_PITCH - 1, PIX_BLOCK, PIX_BLOCK)
    }
  }
  if (sprite.pop && eyesOn) {
    for (const [pc, pr] of sprite.pop) {
      ctx.fillStyle = rgba(env.palette.pop ?? env.theme.ink, 0.9 * m * alphaScale)
      ctx.fillRect(gx + pc * PIX_PITCH, mid + (pr - 3) * PIX_ROW_PITCH - 1, PIX_BLOCK, PIX_BLOCK)
    }
  }
}

const pixGuestParadeDraw = (
  ctx: CanvasRenderingContext2D,
  env: LoaderEnv,
  cx: number,
  mid: number,
  cols: number,
  alphaScale: number,
  state?: LoaderRuntimeState
): void => {
  const left = pixGridLeft(cx, cols)
  for (let i = 0; i < cols; i++) {
    for (let b = -3; b <= 3; b++) {
      ctx.fillStyle = rgba(env.theme.ink, (b === 0 ? 0.2 : 0.08) * alphaScale)
      ctx.fillRect(left + i * PIX_PITCH, mid + b * PIX_ROW_PITCH - 1, PIX_BLOCK, PIX_BLOCK)
    }
  }
  drawPixParadeGuest(ctx, env, cx, mid, alphaScale, state)
}

/**
 * Pixel (collapsed) → the guests keep the booth warm: the LED meter fades and
 * the parade takes over the same grid.
 */
const compactPixelParade: CompactLoaderDraw = (ctx, w, h, env, _state, snap, t) => {
  const p = easeInOutCubic(t)
  pixFrozenFade(ctx, w, h, env, snap, 1 - p)
  pixGuestParadeDraw(ctx, env, w / 2, h / 2, SLOT_COUNT, p)
}

const COMPACT_LOADERS: Record<VisualizerStyleId, CompactLoaderDraw> = {
  classicTape: compactClassicScanner,
  stitches: compactStitchRibbon,
  pixel: compactPixelParade,
  braid: compactBraidBreathe
}

/**
 * Every supported style has a proportionate collapsed loader.
 */
export const getCompactLoader = (id: VisualizerStyleId): CompactLoaderDraw => COMPACT_LOADERS[id]

// ─── Expanded loading ───────────────────────────────────────────────────────

/** The Classic scanner's corner radius and sweep period, shared with its morph. */
export const CLASSIC_SCANNER_RADIUS = CLASSIC_BAR_WIDTH / 2
export const CLASSIC_SCANNER_PERIOD = 2.6

/**
 * Classic → the quiet tape scanner at full width: the tape's dotted silence
 * timeline runs the whole window and a wide sweep wakes each dot with palette
 * ink as it passes. The collapsed design, told at expanded scale.
 */
const drawClassicScannerLoader: LoaderDraw = (ctx, w, h, env) => {
  const mid = h / 2
  const n = Math.floor((w - TAPE_PAD * 2) / CLASSIC_TAPE_SPAN)
  const sweep = ((env.time / CLASSIC_SCANNER_PERIOD) % 1) * (n + 8) - 4
  for (let k = 0; k < n; k++) {
    const glow = Math.pow(Math.max(0, 1 - Math.abs(k - sweep) / 6), 1.6)
    // Hue drifts very slowly across the row, so the whole tape reads as one
    // color at any instant instead of a rainbow
    const inkCol = cycleColor(env.palette, driftPhase(env.colorTime, (k - n / 2) * 0.004))
    const bh = 1.8 + glow * 6.5
    ctx.fillStyle = rgba(mix(env.theme.faint, inkCol, 0.25 + glow * 0.75), 0.26 + glow * 0.62)
    ctx.beginPath()
    ctx.roundRect(
      TAPE_PAD + k * CLASSIC_TAPE_SPAN,
      mid - bh / 2,
      CLASSIC_BAR_WIDTH,
      bh,
      CLASSIC_SCANNER_RADIUS
    )
    ctx.fill()
  }
}

/**
 * Stitches → the full-width ribbon: the three dotted seams keep weaving at a
 * quiet resting amplitude while the anchored crest ripples left to right.
 * Exported because the Stitches morph eases the recorded stitches onto these
 * exact dots and then hands over to this frame.
 */
export const drawStitchRibbonLoader: LoaderDraw = (ctx, w, h, env, state) => {
  const start = (state.stitchRibbonStart ??= env.time)
  for (let strand = 0; strand < 3; strand++) {
    const col = braidStrandColor(env.palette, strand)
    for (const dot of stitchRibbonDots(w, h, env.time, env.time - start, strand)) {
      ctx.fillStyle = rgba(col, dot.alpha)
      ctx.beginPath()
      ctx.arc(dot.x, dot.y, dot.r, 0, 7)
      ctx.fill()
    }
  }
}

/**
 * Pixel → the guest parade across the full grid. Exported because the Pixel
 * morph fades the frozen tape straight into this frame.
 */
export const drawPixelParadeLoader: LoaderDraw = (ctx, w, h, env, state) => {
  const cols = Math.floor((w - TAPE_PAD * 2) / PIX_PITCH)
  pixGuestParadeDraw(ctx, env, w / 2, h / 2, cols, 1, state)
}

/** Sweep period of the expanded Braid loader's traveling crest. */
export const BRAID_LOADER_PERIOD = 2.4
/** Half-width (px) of the crest and how far it overshoots each edge. */
const BRAID_LOADER_CREST_RADIUS = 42
const BRAID_LOADER_CREST_AMP = 6
const BRAID_LOADER_BASE_AMP = 2.1

/**
 * One strand's y on the expanded breathing-weave loader at a canvas x.
 * Exported for the Braid morph, which eases the recorded strands onto these
 * exact curves. The weave now runs the full tape width (like the Classic
 * scanner) so the loader occupies the same row the recording did, and the
 * traveling crest is additive and breath-independent — riding it on the
 * breath let low-breath passes all but vanish.
 */
export const braidLoaderStrandY = (
  x: number,
  w: number,
  mid: number,
  strand: number,
  time: number
): number => {
  const span = w - TAPE_PAD * 2
  const position = (x - TAPE_PAD) / BRAID_EXPANDED_SPAN
  const breath = 0.55 + 0.45 * Math.sin(time * 2.2 - position * 0.5)
  const travel = span + BRAID_LOADER_CREST_RADIUS * 2
  const crest = ((time / BRAID_LOADER_PERIOD) % 1) * travel - BRAID_LOADER_CREST_RADIUS
  const crestGain =
    Math.max(0, 1 - Math.abs(x - TAPE_PAD - crest) / BRAID_LOADER_CREST_RADIUS) ** 1.5
  const amplitude = Math.max(
    0.7,
    BRAID_LOADER_BASE_AMP * breath + crestGain * BRAID_LOADER_CREST_AMP
  )
  return mid + Math.sin(position * 1.22 + strand * BRAID_PHASE_STEP + time * 1.9) * amplitude
}

/** Braid's autonomous loading state: the full-width weave breathes while one
 * clear crest sweeps left to right at a working pace. */
export const drawBraidLoader: LoaderDraw = (ctx, w, h, env) => {
  const mid = h / 2
  const span = w - TAPE_PAD * 2
  const steps = Math.max(12, Math.ceil(span / 2.5))
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.5
  for (let s = 0; s < BRAID_STRANDS; s++) {
    ctx.strokeStyle = rgba(braidDuoColor(env.palette, s), 0.85)
    ctx.beginPath()
    for (let q = 0; q <= steps; q++) {
      const x = TAPE_PAD + (q / steps) * span
      const y = braidLoaderStrandY(x, w, mid, s, env.time)
      if (q === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
}

const LOADERS: Record<VisualizerStyleId, LoaderDraw> = {
  classicTape: drawClassicScannerLoader,
  braid: drawBraidLoader,
  stitches: drawStitchRibbonLoader,
  pixel: drawPixelParadeLoader
}

export const getLoader = (id: VisualizerStyleId): LoaderDraw => LOADERS[id]
