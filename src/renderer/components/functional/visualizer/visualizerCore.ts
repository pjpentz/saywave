// visualizerCore.ts
// Framework-agnostic engine for the recording visualizer system: color palettes,
// the shared amplitude-history "tape", and the four style renderers. This file is
// the source of truth for the approved visual design — do not re-derive the
// drawing math elsewhere; render through VISUALIZER_STYLES.
//
// All styles are canvas-2D and read the same small semantic voice packet
// (envelope, activity, onset, peak, and broad-band balance). Renderers never
// need to interpret raw microphone or FFT data themselves.

import {
  DEFAULT_VISUALIZER_PALETTE_ID,
  DEFAULT_VISUALIZER_STYLE_ID
} from '../../../../common/types/visualizer'
import type { VisualizerPaletteId, VisualizerStyleId } from '../../../../common/types/visualizer'
import type { VoiceFeatures } from '@common/voiceFeatures'

export type { VisualizerPaletteId, VisualizerStyleId } from '../../../../common/types/visualizer'

export type RGB = readonly [number, number, number]
export type ThemeName = 'light' | 'dark'

export const DEFAULT_STYLE_ID = DEFAULT_VISUALIZER_STYLE_ID
export const DEFAULT_PALETTE_ID = DEFAULT_VISUALIZER_PALETTE_ID

/** Tape geometry shared by every style (px, seconds) */
export const TAPE_STEP = 0.03
const SPAN = 4
const BW = 1.75
const PAD = 10
// Exposed for transitionCore, which must redraw tape elements mid-morph.
export { SPAN as TAPE_SPAN, BW as TAPE_BAR_WIDTH, PAD as TAPE_PAD }
/** Scroll speed in px/s for the expanded tape renderers. */
export const TAPE_SPEED = SPAN / TAPE_STEP
/** The calmer tape styles retain more history and move at a more deliberate pace. */
export const SLOW_TAPE_RATE = 0.72
/**
 * Classic's solid tape reads best a touch slower than the shared slow rate —
 * the record breathes instead of streaming. Only Classic's history advances
 * at this rate; every other slow style keeps SLOW_TAPE_RATE.
 */
export const CLASSIC_TAPE_RATE = 0.58
/** Pixel's ticker drifts continuously rather than stepping a sampled grid. */
export const PIXEL_TAPE_RATE = 0.5
/**
 * Compact geometry shared with the recording-to-loader morphs. Classic reads
 * the tape at half rate (every other sample), so a word prints
 * roughly half the bars in a tight cluster — painting less as the user
 * speaks, with a bar's width of air between the bars.
 */
export const CLASSIC_TAPE_SPAN = 4
/**
 * Classic bar width — kept at a whole pixel: fractional widths land off the
 * pixel grid and antialias into a blurry edge, especially on 1x displays.
 */
export const CLASSIC_BAR_WIDTH = 2
/**
 * Square bar ends. Rounded caps on a 2px bar antialias the top/bottom pixel
 * rows into partial coverage — soft edges that compound the blur feel.
 */
export const CLASSIC_BAR_RADIUS = 0
export const CLASSIC_HEIGHT_RATIO = 0.25
/**
 * Speech level below which a Classic sample prints as a timeline dot rather
 * than a bar. Raised above the analyser's floor on purpose: the fading tail
 * of each word drops to dots instead of a fringe of small bars, which keeps
 * a word's cluster tight. Shared by the morph and the loader's hue hold.
 */
export const CLASSIC_SILENCE_LEVEL = 0.07
export const CLASSIC_HEIGHT_GAIN = 0.36
export const BRAID_HEIGHT_RATIO = 0.2
/**
 * Braid's twist frequency (radians per tape sample) and history rate. Both sit
 * a touch below the shared slow values: wider curls advancing a little more
 * deliberately read as the calm dictation band rather than a fast scribble.
 */
export const BRAID_TWIST = 0.36
export const BRAID_TAPE_RATE = 0.52
/**
 * Braid is a two-strand weave: the primary ink thread and the pop accent
 * cross a half-turn apart, so the tape reads as one twisted thread of
 * figure-eights — cleaner and more minimal than the original three-strand
 * braid, which stays the vocabulary of Stitches.
 */
export const BRAID_STRANDS = 2
export const BRAID_PHASE_STEP = Math.PI
/** Collapsed Braid meter geometry — wider and taller than the shared slots so
 * the weave fills the 32px pill window. Shared with its loading morph. */
export const BRAID_COMPACT_SPAN = 4.6
export const BRAID_COMPACT_AMP = 0.28
export const STITCHES_HEIGHT_RATIO = 0.26
/**
 * Stitches reads the tape a touch slower than the shared slow rate. Its
 * stepped 4px tick and alternating-column twinkle are the stitching effect
 * itself and stay untouched — calming the style is done with pace and height
 * only.
 */
export const STITCHES_TAPE_RATE = 0.62
/**
 * Stitches' height response: identical to the shared curve at whisper levels
 * (which read exactly right) and soft-compressed above the knee, so ordinary
 * speech sits noticeably lower and near-full-height stitches become
 * occasional peaks rather than the norm. Shared with the morph so the seam
 * never re-heights a stitch.
 */
export const STITCHES_KNEE = 0.35
export const stitchesAmplitude = (level: number): number => {
  const response = voiceResponse(level, 0.72)
  return response <= STITCHES_KNEE ? response : STITCHES_KNEE + (response - STITCHES_KNEE) * 0.5
}
/**
 * Stitches' age fade: full ink for the recent record, easing out only over
 * the tape's final stretch. The old linear fade left everything past center
 * semi-transparent, which read as haze rather than a tape edge.
 */
export const stitchesAgeFade = (age: number): number =>
  1 - Math.pow(Math.max(0, (age - 0.55) / 0.45), 1.4) * 0.75

/** How fast the palette cycle drifts through history (~15s per full cycle) */
export const CYCLE_RATE = 0.068
/**
 * Where in the ramp the drift begins. Phase 0 is the ramp's darkest stop, so
 * a raw clock would open every take on its heaviest color — starting at the
 * lightest stop instead opens recordings in the grays and eases them into
 * the darks.
 */
export const CYCLE_START_PHASE = 2 / 3
/** Palette phase for a clock time — every capture site goes through this. */
export const timeCyclePhase = (time: number): number => (time * CYCLE_RATE + CYCLE_START_PHASE) % 1

export interface PaletteVariant {
  /** Three neighborly colors the tape drifts through over time */
  cycle: [RGB, RGB, RGB]
  /** Accent for loud moments. */
  hot: RGB
  /** Optional contrast accent blended in for a narrow slice of the cycle */
  pop?: RGB
}

export interface VisualizerPalette {
  id: VisualizerPaletteId
  label: string
  dark: PaletteVariant
  light: PaletteVariant
}

/**
 * The approved palettes — a minimal, ink-first system. Four of the five
 * share the same near-neutral cycle (deep ink, mid gray, light gray in
 * light mode; inverted on dark): the tape reads as monochrome bars, and
 * color appears only as the sparse `pop` accent — coral, cobalt, or
 * magenta — so each colorway is "ink plus one spark". Slate is the one
 * tinted variant: the same idea with the neutrals leaning blue-gray and a
 * teal spark. Mono is the no-color member — the identical neutral
 * ramp with no pop at all. `hot` is the ramp's extreme (deepest ink on
 * light, near-white on dark), used for loud-moment marks; Classic softens it
 * via printedInk so its dense field stays smooth.
 */
// Shared canvas color tokens keep recording, loading, and their handoff in the
// same family. Dark ink lifts the quiet stop while softening peak whites; the
// accents gain lightness without the neon saturation of a direct inversion.
const DARK_INK_CYCLE: PaletteVariant['cycle'] = [
  [218, 222, 229],
  [177, 185, 197],
  [142, 153, 170]
]
const DARK_HOT: RGB = [239, 242, 247]

export const VISUALIZER_PALETTES: VisualizerPalette[] = [
  {
    id: 'mono',
    label: 'Mono',
    dark: {
      cycle: DARK_INK_CYCLE,
      hot: DARK_HOT
    },
    light: {
      cycle: [
        [70, 80, 96],
        [116, 126, 140],
        [160, 168, 180]
      ],
      hot: [34, 42, 54]
    }
  },
  {
    // Ink & Coral: mono bars, one coral accent
    id: 'infrared',
    label: 'Ink & Coral',
    dark: {
      cycle: DARK_INK_CYCLE,
      hot: DARK_HOT,
      pop: [255, 145, 126]
    },
    light: {
      cycle: [
        [70, 80, 96],
        [116, 126, 140],
        [160, 168, 180]
      ],
      hot: [34, 42, 54],
      pop: [239, 84, 56]
    }
  },
  {
    // Ink & Cobalt: mono bars, one electric-blue accent
    id: 'bloom',
    label: 'Ink & Cobalt',
    dark: {
      cycle: DARK_INK_CYCLE,
      hot: DARK_HOT,
      pop: [132, 161, 255]
    },
    light: {
      cycle: [
        [70, 80, 96],
        [116, 126, 140],
        [160, 168, 180]
      ],
      hot: [34, 42, 54],
      pop: [35, 79, 232]
    }
  },
  {
    // Ink & Magenta: mono bars, one hot-magenta accent
    id: 'galaxy',
    label: 'Ink & Magenta',
    dark: {
      cycle: DARK_INK_CYCLE,
      hot: DARK_HOT,
      pop: [240, 143, 192]
    },
    light: {
      cycle: [
        [70, 80, 96],
        [116, 126, 140],
        [160, 168, 180]
      ],
      hot: [34, 42, 54],
      pop: [219, 39, 119]
    }
  },
  {
    // Slate: cool blue-teal gray neutrals with a teal spark
    id: 'jade',
    label: 'Slate',
    dark: {
      cycle: [
        [159, 183, 196],
        [205, 219, 227],
        [132, 158, 175]
      ],
      hot: [230, 240, 245],
      pop: [110, 208, 197]
    },
    light: {
      cycle: [
        [70, 96, 116],
        [124, 152, 170],
        [56, 80, 100]
      ],
      hot: [36, 56, 72],
      pop: [16, 150, 138]
    }
  }
]

export interface ThemeTokens {
  isDark: boolean
  ink: RGB
  faint: RGB
}

export const THEME_TOKENS: Record<ThemeName, ThemeTokens> = {
  dark: { isDark: true, ink: [218, 222, 229], faint: [151, 160, 178] },
  light: { isDark: false, ink: [23, 32, 46], faint: [120, 130, 146] }
}

export const getPalette = (id: VisualizerPaletteId): VisualizerPalette =>
  VISUALIZER_PALETTES.find((p) => p.id === id) ?? VISUALIZER_PALETTES[1]

export const getPaletteVariant = (id: VisualizerPaletteId, theme: ThemeName): PaletteVariant =>
  getPalette(id)[theme]

export const rgba = (c: RGB, a: number): string => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`
export const rgb = (c: RGB): string => `rgb(${c[0]}, ${c[1]}, ${c[2]})`
export const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t)
]

/**
 * Solid color for a palette swatch dot. The optional pop color is the only
 * distinguishing hue in the ink palettes, so the picker shows it directly
 * instead of implying that the swatch's mixed tones are another setting.
 */
export const paletteSwatchColor = (id: VisualizerPaletteId, theme: ThemeName): string => {
  const p = getPaletteVariant(id, theme)
  return rgb(p.pop ?? p.cycle[0])
}

/**
 * Loop through the palette's 3 cycle colors; phase is 0..1. The cycle stays
 * strictly inside the swatch's family — the pop accent never drifts in. Pop
 * is reserved for deliberate accent marks (the sparse Classic
 * accents), fixed and unchanging, so contrast always reads as intentional
 * punctuation rather than a passing tint.
 */
export function cycleColor(palette: PaletteVariant, phase: number): RGB {
  const pp = ((phase % 1) + 1) % 1
  const p = pp * 3
  const i = Math.floor(p) % 3
  return mix(palette.cycle[i], palette.cycle[(i + 1) % 3], p - Math.floor(p))
}

export interface TapeSample {
  /** Smoothed level 0..1 at capture time */
  v: number
  peak: number
  /** Syllable onset strength captured at this point on the tape. */
  onset: number
  /** Broad-band voice color, frozen with the sample. */
  low: number
  mid: number
  high: number
  /** Palette cycle phase frozen at capture time */
  phase: number
  /** Per-sample random, frozen so history doesn't flicker as it scrolls */
  r: number
  /** Monotonic sample index */
  i: number
}

/**
 * The shared amplitude history all styles read. Push time-smoothed levels via
 * advance(); styles index it newest-first with at()/at2().
 */
export class TapeHistory {
  private samples: TapeSample[] = []
  private acc = 0
  private idx = 0

  constructor(private readonly random: () => number = Math.random) {}

  /** Sample the current voice frame onto the tape. Call once per animation frame. */
  advance(voice: VoiceFeatures, dt: number, time: number): void {
    this.acc += dt
    while (this.acc >= TAPE_STEP) {
      this.acc -= TAPE_STEP
      this.samples.push({
        // Silence can leave neutral timelines in a style, but it never writes
        // a colored voice artifact into the shared history.
        v: voice.speechActive ? voice.level : 0,
        peak: voice.speechActive ? voice.peak : 0,
        onset: voice.speechActive ? voice.onset : 0,
        low: voice.low,
        mid: voice.mid,
        high: voice.high,
        phase: timeCyclePhase(time),
        r: this.random(),
        i: this.idx++
      })
      if (this.samples.length > 900) this.samples.shift()
    }
  }

  get length(): number {
    return this.samples.length
  }

  /** k-th sample counting back from the newest (0 = newest) */
  at(k: number): TapeSample | undefined {
    return this.samples[this.samples.length - 1 - k]
  }

  /**
   * Strided accessor for the calmer styles: every `step`-th sample, anchored
   * to indices divisible by the stride so per-sample randomness doesn't
   * flicker as new samples land.
   */
  atStep(k: number, step: number): TapeSample | undefined {
    const last = this.samples[this.samples.length - 1]
    return this.at(k * step + (last ? last.i % step : 0))
  }

  stepCount(step: number): number {
    return Math.max(0, Math.floor((this.samples.length - 1) / step))
  }

  /**
   * Continuous scroll progress (0..1 of one drawn-bar span) for strided
   * readers. Strided bars hold position for `step` sample periods and then
   * jump a whole span at once — a visible judder. This fraction spans the
   * newest sample's stride phase plus the accumulator's progress toward the
   * next sample, so shifting bars left by it makes the tape glide: it grows
   * smoothly to 1 exactly as the next anchor sample lands and the bar
   * indices step back by one.
   */
  stepScroll(step: number): number {
    const last = this.samples[this.samples.length - 1]
    return ((last ? last.i % step : 0) + this.acc / TAPE_STEP) / step
  }

  /** Half-speed accessor — the stride-2 read used by Classic. */
  at2(k: number): TapeSample | undefined {
    return this.atStep(k, 2)
  }

  halfCount(): number {
    return this.stepCount(2)
  }

  halfScroll(): number {
    return this.stepScroll(2)
  }

  barCount(w: number): number {
    return Math.min(this.samples.length, Math.floor((w - PAD * 2) / SPAN))
  }
}

export interface DrawEnv {
  history: TapeHistory
  /** Shared semantic voice features used consistently by every style. */
  voice: VoiceFeatures
  /** Monotonic time in seconds (drives color drift and wobble) */
  time: number
  /** Seconds since last frame, clamped by the caller (~0.016) */
  dt: number
  /** Current horizontal tape speed in px/s for the selected style. */
  tapeSpeed: number
  /** Whether this draw is a compact style-picker preview. */
  isPreview: boolean
  /** Random source; deterministic for previews and non-deterministic while recording. */
  random: () => number
  palette: PaletteVariant
  theme: ThemeTokens
  reducedMotion: boolean
}

/**
 * One Pixel guest riding the expanded ticker. The guest is anchored by the
 * tape sample index it was stamped at, not by a screen column, so it steps
 * left in lockstep with the samples underneath it and the columns it covers
 * can be resolved fresh every frame.
 */
export interface PixTapeGuest {
  /** Stamp-time tape sample index, snapped to the columns' even anchor */
  i0: number
  /** Which PIX_CHARS sprite this guest is */
  idx: number
  /** Clock time it appeared, for the short fade-in */
  born: number
  /** Drawn entirely in the palette's fixed pop accent */
  pop: boolean
  /** Palette cycle phase frozen at stamp time */
  phase: number
  /** Drawn-column offset from the write head, recomputed each frame from i0 */
  k0: number
}

/** Per-canvas mutable state so any style can render in any window */
export interface StyleRuntimeState {
  /** Fixed slots used by the collapsed, non-scrolling amplitude meter. */
  compactLevels?: number[]
  /** Smoothed envelope behind Classic's collapsed speaking meter */
  compactSpeakAmp?: number
  /** Collapsed Pixel: mouth envelope, falling peaks, per-column ink strikes */
  compactPixAmp?: number
  compactPixPeak?: number[]
  compactPixInk?: number[]
  compactPixCooldown?: number
  compactPixHold?: number
  compactPixIdx?: number
  compactPixLastOnsetSerial?: number
  /** Expanded Pixel ticker: the guests currently riding the tape */
  pixGuests?: PixTapeGuest[]
  pixGuestCooldown?: number
  pixLastOnsetSerial?: number
}

export interface VisualizerStyle {
  id: VisualizerStyleId
  label: string
  /** Multiplier applied to horizontal tape movement (env.tapeSpeed). */
  tapeRate: number
  /**
   * Rate the shared slow history advances at while this style records.
   * Styles with tapeRate 1 read the full-rate history instead and ignore
   * this. Classic, Braid, and Stitches each diverge from SLOW_TAPE_RATE —
   * see CLASSIC_TAPE_RATE, BRAID_TAPE_RATE, and STITCHES_TAPE_RATE.
   */
  historyRate?: number
  draw: (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    env: DrawEnv,
    state: StyleRuntimeState
  ) => void
}

// The analyser already gates and smooths microphone input. This final visual
// floor removes the small residual idle signal, while the response curve gives
// normal speech enough range without making every sound look like a peak.
const VISUAL_NOISE_FLOOR = 0.015
// Keep the family expressive without letting ordinary speech touch the top
// and bottom edges of the compact 114px recording window.
const VISUAL_HEIGHT_SCALE = 0.82
export const voiceResponse = (level: number, exponent: number): number => {
  const normalized = Math.max(
    0,
    Math.min(1, (level - VISUAL_NOISE_FLOOR) / (1 - VISUAL_NOISE_FLOOR))
  )
  return Math.pow(normalized, exponent) * VISUAL_HEIGHT_SCALE
}

/**
 * Classic's per-bar amplitude. The smoothed envelope alone prints a word as
 * a flat block — adjacent samples differ by a few percent. Real bar-to-bar
 * texture comes from how the word was spoken: syllable onsets punch above
 * the envelope while each sample's frozen grain breaks up the smoothed body,
 * so the same word never prints the same way twice. The grain range is wide
 * and bottom-skewed — mostly shorter bars with scattered tall ones — so a
 * word reads as a varied skyline rather than a dense hedge.
 */
export const classicBarAmplitude = (smp: TapeSample): number =>
  voiceResponse(smp.v, 0.8) * (0.18 + Math.pow(smp.r, 2) * 1.02) * (1 + smp.onset * 1.2)

/**
 * Softened ink for Classic's dense printed tape. The emphasis reads as a
 * slightly deeper note of the palette rather than a separate, heavy field.
 */
export const printedInk = (palette: PaletteVariant): RGB => mix(palette.hot, palette.cycle[0], 0.65)

/**
 * Three-strand colors under the ink-first palette system: two ink threads
 * (primary and secondary) with the fixed pop accent woven through as the
 * third. Coloring all three strands from the near-neutral cycle read as
 * three grays — the accent thread is what keeps the weave's character.
 * Used by Stitches (tape, meter, loaders) — Braid's two strands take
 * braidDuoColor.
 */
export const braidStrandColor = (palette: PaletteVariant, strand: number): RGB =>
  strand === 2
    ? (palette.pop ?? palette.cycle[1])
    : strand === 1
      ? palette.cycle[2]
      : palette.cycle[0]

/**
 * The two-strand Braid inks: primary ink crossed with the pop accent — "ink
 * plus one spark", with no gray middle thread. Shared by the renderer, both
 * breathing-weave loaders, and the morphs between them. Mono uses the strongest
 * ink and quietest cycle stop so overlapping strands remain distinct in either
 * theme without changing the palette of the other visualization styles.
 */
export const braidDuoColor = (palette: PaletteVariant, strand: number): RGB =>
  strand === 1 ? (palette.pop ?? palette.cycle[2]) : palette.pop ? palette.cycle[0] : palette.hot

export interface BraidStrandPoint {
  x: number
  y: number
}

/**
 * Amplitude eases down over the last 30px of tape so the strand tips — and
 * the head dots riding them — move in a smaller envelope while the body still
 * shows the full voice. The floor keeps enough travel for the two dots to
 * visibly part and meet.
 */
const BRAID_HEAD_TAPER_ZONE = 30
const BRAID_HEAD_TAPER_FLOOR = 0.35
const braidHeadTaper = (x: number, w: number): number => {
  const d = w - PAD - x
  return d >= BRAID_HEAD_TAPER_ZONE
    ? 1
    : BRAID_HEAD_TAPER_FLOOR + (1 - BRAID_HEAD_TAPER_FLOOR) * (d / BRAID_HEAD_TAPER_ZONE)
}

/**
 * Expanded Braid strand geometry, shared with the loader morph so the
 * transition can carry these exact vertices into the breathing weave.
 *
 * Three choices keep the strands calm at speaking pace:
 * - Positions anchor on the accumulator's fractional progress toward the next
 *   sample, so the weave glides left instead of stepping a whole span each
 *   time a sample lands.
 * - Each vertex blends its neighbors' envelopes (3-tap) before shaping the
 *   curve — raw per-sample level differences read as strand jitter once the
 *   twist amplifies them.
 * - Amplitude tapers toward the right edge (braidHeadTaper), so the tips
 *   bob in a fraction of the body's range.
 * The head vertex is pinned to the right edge, its twist phase advancing with
 * the fractional index and its amplitude tracking the live voice, so the
 * strand tips never pop between samples.
 */
export const braidStrandPoints = (
  history: TapeHistory,
  voice: VoiceFeatures,
  w: number,
  h: number,
  strand: number
): BraidStrandPoint[] => {
  const mid = h / 2
  const n = history.barCount(w)
  if (n < 6) return []
  const frac = history.stepScroll(1)
  const pts: BraidStrandPoint[] = []
  for (let k = n - 1; k >= 0; k--) {
    const smp = history.at(k)
    if (!smp) continue
    const prev = history.at(k + 1) ?? smp
    const next = history.at(k - 1) ?? smp
    const x = w - PAD - (k + frac) * SPAN
    const amplitude = voiceResponse((prev.v + smp.v * 2 + next.v) / 4, 0.72) * braidHeadTaper(x, w)
    // sample index drives the twist phase, so the weave scrolls with the tape
    const y =
      mid +
      Math.sin(smp.i * BRAID_TWIST + strand * BRAID_PHASE_STEP) * amplitude * h * BRAID_HEIGHT_RATIO
    pts.push({ x, y })
  }
  const headIndex = (history.at(0)?.i ?? 0) + frac
  const headAmplitude =
    (voice.speechActive ? voiceResponse(voice.level, 0.72) : 0) * BRAID_HEAD_TAPER_FLOOR
  pts.push({
    x: w - PAD,
    y:
      mid +
      Math.sin(headIndex * BRAID_TWIST + strand * BRAID_PHASE_STEP) *
        headAmplitude *
        h *
        BRAID_HEIGHT_RATIO
  })
  return pts
}

/**
 * Collapsed Braid weave geometry — one strand's 7 slot vertices for a level
 * set. Shared by the live meter and the collapsed loading morph so the
 * handoff's first frame is the meter's exact final frame.
 */
export const braidCompactStrandPoints = (
  cx: number,
  h: number,
  levels: number[],
  strand: number,
  time: number
): BraidStrandPoint[] => {
  const left = cx - ((SLOT_COUNT - 1) * BRAID_COMPACT_SPAN) / 2
  return levels.map((level, index) => ({
    x: left + index * BRAID_COMPACT_SPAN,
    y:
      h / 2 +
      Math.sin(index * 1.22 + strand * BRAID_PHASE_STEP + time * 1.2) *
        Math.max(0.7, level * h * BRAID_COMPACT_AMP)
  }))
}

/** The braid curves' shared stroke: a midpoint-smoothed open path through pts. */
export const strokeBraidPath = (ctx: CanvasRenderingContext2D, pts: BraidStrandPoint[]): void => {
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let q = 1; q < pts.length - 1; q++) {
    const xc = (pts[q].x + pts[q + 1].x) / 2
    const yc = (pts[q].y + pts[q + 1].y) / 2
    ctx.quadraticCurveTo(pts[q].x, pts[q].y, xc, yc)
  }
  ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y)
  ctx.stroke()
}

/**
 * The collapsed Braid talking weave. Lives here (not in compactVisualizerCore)
 * because the collapsed loading morph must draw the identical frame at
 * progress 0 and loaderCore cannot import compactVisualizerCore.
 * Wider slots and a taller envelope than the shared compact grid, so the
 * two-strand weave fills the 32px pill window instead of floating in it.
 */
export const drawBraidCompactWeave = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  h: number,
  levels: number[],
  palette: PaletteVariant,
  time: number
): void => {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.25
  for (let strand = 0; strand < BRAID_STRANDS; strand++) {
    ctx.strokeStyle = rgba(braidDuoColor(palette, strand), 0.82)
    strokeBraidPath(ctx, braidCompactStrandPoints(cx, h, levels, strand, time))
  }
}

export interface StitchesCompactDot {
  x: number
  y: number
  r: number
  alpha: number
}

/**
 * Collapsed Stitches meter geometry — one strand's 7 slot dots for a level
 * set. Shared by the live meter and the collapsed ribbon morph so the
 * handoff's first frame is the meter's exact final frame.
 */
export const stitchesCompactDots = (
  cx: number,
  h: number,
  levels: number[],
  strand: number,
  time: number
): StitchesCompactDot[] => {
  const left = cx - ((SLOT_COUNT - 1) * SLOT_SPAN) / 2
  return levels.map((level, index) => ({
    x: left + index * SLOT_SPAN,
    y:
      h / 2 +
      Math.sin(index * 1.22 + strand * 2.094 + time * 1.2) * Math.max(0.7, level * h * 0.22),
    r: 1.05 + level * 0.5,
    alpha: 0.55 + Math.min(0.4, level * 0.6)
  }))
}

/**
 * The collapsed Stitches talking weave. Lives here (not in
 * compactVisualizerCore) because the collapsed loading morph must draw the
 * identical frame at progress 0 and loaderCore cannot import
 * compactVisualizerCore.
 */
export const drawStitchesCompactWeave = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  h: number,
  levels: number[],
  palette: PaletteVariant,
  time: number
): void => {
  for (let strand = 0; strand < 3; strand++) {
    const strandCol = braidStrandColor(palette, strand)
    for (const dot of stitchesCompactDots(cx, h, levels, strand, time)) {
      if (dot.alpha <= 0) continue
      ctx.fillStyle = rgba(strandCol, dot.alpha)
      ctx.beginPath()
      ctx.arc(dot.x, dot.y, dot.r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

/**
 * Sheer-black emphasis for Classic is binary: a bar is either family ink or
 * a clear near-black mark. Blending gradually toward black muddied every
 * moderately loud bar and dragged the whole record dark — the tape should
 * stay in its palette with black used sparingly, like the colorway mocks.
 */
export const classicAccentMix = (smp: TapeSample): number => {
  const emphasis = Math.max(0, Math.min(1, (smp.peak - 0.42) / 0.58)) * 0.55 + smp.onset * 0.35
  // Random thinning keeps black a hint: sustained loudness holds `peak` above
  // the threshold for many consecutive samples, which printed solid black
  // runs — thinning breaks those into scattered single marks. Both the bar
  // and the thinning are deliberately strict: dark marks should be rare
  // punctuation on the mostly-neutral tape, a couple per phrase at most.
  return emphasis > 0.55 && (smp.r * 577) % 1 < 0.25 ? 0.9 : 0
}

/**
 * Secondary marks are semantic, not scattered: a sample prints in the
 * palette's lighter secondary when its high band (2–5 kHz) dominates the
 * low (85–350 Hz) — the unvoiced texture of speech (sibilants, fricatives,
 * breath) — while voiced, resonant speech keeps the primary ink. The band
 * balance is smoothed over ~0.12s upstream, so runs change color at phoneme
 * frequency rather than per bar; the tape never vibrates like op-art, and
 * every tonal choice has an answer: light = consonants, dark = vowels.
 */
export const classicSecondaryMark = (smp: TapeSample): boolean => smp.high >= smp.low

/**
 * Accent gate for Classic bars — a sparse cadence: an occasional emphasized
 * syllable prints in the pop accent. Shared with the morph so the seam
 * never recolors a bar.
 */
export const classicPopMark = (smp: TapeSample): boolean => smp.onset > 0.15 && smp.r < 0.28

/**
 * Classic's age fade: full ink for most of the tape, easing down only over
 * the final stretch. A linear fade across the whole record left everything
 * left-of-center semi-transparent, which reads as blur.
 */
export const classicAgeFade = (age: number): number =>
  1 - Math.pow(Math.max(0, (age - 0.7) / 0.3), 1.5) * 0.25

/** Deterministic per-index jitter so frames don't flicker (no random stream) */
export const jitter = (i: number): number => {
  const s = Math.sin(i * 12.9898) * 43758.5453
  return s - Math.floor(s)
}

/**
 * Compact-meter slot geometry — shared by the collapsed talking meters, the
 * compact loading morphs, and the transitions that redraw the frozen meter.
 * Living here keeps compactVisualizerCore and loaderCore acyclic.
 */
export const SLOT_COUNT = 7
export const SLOT_SPAN = 4
export const BAR_WIDTH = 2
export const WAVE_WIDTH = (SLOT_COUNT - 1) * SLOT_SPAN + BAR_WIDTH

/** Shared motion math for renderers, loaders, and morphs. */
export const clamp01 = (t: number): number => Math.max(0, Math.min(1, t))
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3)

/**
 * Pixel (retro) shared material — LED-matrix pixel art on chunky 2px cells.
 * The guest sprites are 7×7 characters (invader, heart, smiley, note) the
 * meter resolves into on strong syllables and the Guest-parade loader cycles
 * through; `pop` lists [col,row] cells drawn in the accent color, `popAll`
 * tints the whole sprite. Shared by the talking meter, the expanded ticker,
 * and the loader so a guest never changes identity across states.
 */
export interface PixGuestSprite {
  rows: readonly string[]
  pop?: ReadonlyArray<readonly [number, number]>
  popAll?: boolean
}

export const PIX_CHARS: readonly PixGuestSprite[] = [
  {
    rows: ['.......', '..X.X..', '.XXXXX.', 'XX.X.XX', 'XXXXXXX', '.X...X.', '.......'],
    pop: [
      [2, 3],
      [4, 3]
    ]
  },
  {
    rows: ['.......', '.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'],
    popAll: true
  },
  {
    rows: ['.XXXXX.', 'X.....X', 'X.X.X.X', 'X.....X', 'X.XXX.X', 'X.....X', '.XXXXX.'],
    pop: [
      [2, 2],
      [4, 2]
    ]
  },
  { rows: ['...XX..', '...X.X.', '...X...', '...X...', '...X...', '.XXX...', '.XXX...'] }
] as const

/** Seconds a resolved guest holds before dissolving back into the meter. */
export const PIX_CHAR_HOLD = 0.9

/**
 * Mouth-shaped per-column block caps for the inked LED meter (1-2-3-3-3-2-1),
 * so the meter never goes bushy at the outer columns.
 */
export const PIX_CAP = [1, 2, 3, 3, 3, 2, 1] as const

/**
 * The four approved visualizer styles.
 */
export const VISUALIZER_STYLES: VisualizerStyle[] = [
  {
    id: 'classicTape',
    label: 'Classic',
    tapeRate: SLOW_TAPE_RATE,
    historyRate: CLASSIC_TAPE_RATE,
    draw: (ctx, w, h, env) => {
      const mid = h / 2
      const { history, palette, theme } = env
      // No baseline: a full-width hairline reads as a line running straight
      // through the take. The silence dots already carry the timeline, so the
      // record is nothing but what was actually spoken.
      // Half-rate read: one bar per two tape samples keeps the record honest
      // while painting far fewer marks — the minimal, airy read. The
      // sub-step scroll keeps the tape gliding between bar-steps.
      const scroll = history.halfScroll() * CLASSIC_TAPE_SPAN
      const n = Math.min(history.halfCount(), Math.floor((w - PAD * 2) / CLASSIC_TAPE_SPAN))
      for (let k = 0; k < n; k++) {
        const smp = history.at2(k)
        if (!smp) continue
        const x = w - PAD - CLASSIC_BAR_WIDTH - k * CLASSIC_TAPE_SPAN - scroll
        const age = k / n
        // Silence reads as a dotted timeline instead of minimum-height bars,
        // so speech clusters stand apart rather than sitting on a continuous
        // fuzzy strip — the pauses are part of the record.
        if (smp.v < CLASSIC_SILENCE_LEVEL) {
          ctx.fillStyle = rgba(theme.faint, 0.24 * classicAgeFade(age))
          ctx.beginPath()
          ctx.roundRect(x, mid - 0.9, CLASSIC_BAR_WIDTH, 1.8, 0.9)
          ctx.fill()
          continue
        }
        // The steeper response curve and lower cap keep mid-level speech
        // slender, so only genuine peaks approach full height
        const amplitude = classicBarAmplitude(smp)
        const bh = Math.max(
          3,
          Math.min(h * CLASSIC_HEIGHT_RATIO, amplitude * h * CLASSIC_HEIGHT_GAIN)
        )
        // Every tonal choice is semantic: syllable attacks print in the fixed
        // pop accent, genuine emphasis prints a clear sheer-black mark,
        // high-band-dominant samples (consonants, sibilants) take the lighter
        // secondary, and voiced resonant speech keeps the primary ink (Mono,
        // which has no pop, uses a shifted cycle shade for its accents).
        const accent = classicAccentMix(smp)
        const col = classicPopMark(smp)
          ? (palette.pop ?? cycleColor(palette, smp.phase + 1 / 3))
          : accent > 0
            ? mix(cycleColor(palette, smp.phase), printedInk(palette), accent)
            : classicSecondaryMark(smp)
              ? palette.cycle[2]
              : cycleColor(palette, smp.phase)
        // Speech prints near-opaque and holds that ink almost to the end of
        // the tape. Scaling alpha by the sample's own level made quiet
        // syllables ghostly against loud ones — a printed waveform is solid
        // everywhere it was written; only height carries loudness. The
        // rounded caps are what keep the solid bars from reading as a fence.
        ctx.fillStyle = rgba(col, 0.92 * classicAgeFade(age))
        ctx.beginPath()
        ctx.roundRect(x, mid - bh / 2, CLASSIC_BAR_WIDTH, bh, CLASSIC_BAR_WIDTH / 2)
        ctx.fill()
      }
    }
  },

  {
    id: 'braid',
    label: 'Braid',
    tapeRate: SLOW_TAPE_RATE,
    historyRate: BRAID_TAPE_RATE,
    draw: (ctx, w, h, env) => {
      const { palette } = env
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (let strand = 0; strand < BRAID_STRANDS; strand++) {
        const pts = braidStrandPoints(env.history, env.voice, w, h, strand)
        if (pts.length < 3) continue
        const strandCol = braidDuoColor(palette, strand)
        const grad = ctx.createLinearGradient(PAD, 0, w - PAD, 0)
        grad.addColorStop(0, rgba(strandCol, 0))
        grad.addColorStop(0.35, rgba(strandCol, 0.4))
        grad.addColorStop(1, rgba(strandCol, 0.9))
        ctx.strokeStyle = grad
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.moveTo(pts[0].x, pts[0].y)
        for (let q = 1; q < pts.length - 1; q++) {
          const xc = (pts[q].x + pts[q + 1].x) / 2
          const yc = (pts[q].y + pts[q + 1].y) / 2
          ctx.quadraticCurveTo(pts[q].x, pts[q].y, xc, yc)
        }
        const head = pts[pts.length - 1]
        ctx.lineTo(head.x, head.y)
        ctx.stroke()
        ctx.fillStyle = rgba(strandCol, 0.95)
        ctx.beginPath()
        ctx.arc(head.x, head.y, 2, 0, 7)
        ctx.fill()
      }
    }
  },

  {
    id: 'stitches',
    label: 'Stitches',
    tapeRate: SLOW_TAPE_RATE,
    historyRate: STITCHES_TAPE_RATE,
    // The braid's weave read as discrete stitches instead of drawn threads:
    // the same three strands and the same twist math, sampled every other
    // bar so the tape reads as hand-sewn dotted seams.
    draw: (ctx, w, h, env) => {
      const mid = h / 2
      const { history, palette } = env
      const n = history.barCount(w)
      if (n < 6) return
      for (let strand = 0; strand < 3; strand++) {
        const strandCol = braidStrandColor(palette, strand)
        for (let k = n - 1; k >= 0; k -= 2) {
          const smp = history.at(k)
          if (!smp) continue
          const amplitude = stitchesAmplitude(smp.v)
          // Sample index drives the twist phase, so a stitch keeps its place
          // in the weave as the tape scrolls
          const y =
            mid + Math.sin(smp.i * 0.42 + strand * 2.094) * amplitude * h * STITCHES_HEIGHT_RATIO
          ctx.fillStyle = rgba(strandCol, stitchesAgeFade(k / n) * 0.9)
          ctx.beginPath()
          ctx.arc(w - PAD - k * SPAN, y, 1.15 + amplitude * 0.5, 0, 7)
          ctx.fill()
        }
        // Each strand keeps a bright head stitch at the needle, so the three
        // seams stay distinguishable where they are being sewn
        const head = history.at(0)
        if (!head) continue
        const headAmplitude = stitchesAmplitude(head.v)
        const headY =
          mid + Math.sin(head.i * 0.42 + strand * 2.094) * headAmplitude * h * STITCHES_HEIGHT_RATIO
        ctx.fillStyle = rgba(strandCol, 0.95)
        ctx.beginPath()
        ctx.arc(w - PAD, headY, 2, 0, 7)
        ctx.fill()
      }
    }
  },

  {
    id: 'pixel',
    label: 'Pixel',
    tapeRate: PIXEL_TAPE_RATE,
    historyRate: SLOW_TAPE_RATE,
    // An LED ticker on chunky 2px cells: loudness darkens the ink rather than
    // only raising the level, and strong syllables resolve a pixel guest that
    // rides the tape with the samples that summoned it.
    draw: (ctx, w, h, env, state) => {
      const mid = h / 2
      const { history, palette, theme, voice, time, dt, random } = env
      const pitch = 4
      const count = Math.min(history.halfCount(), Math.floor((w - PAD * 2 - 8) / pitch))
      const guests = (state.pixGuests ??= [])
      let cooldown = state.pixGuestCooldown ?? 2 + random() * 3
      if (dt > 0) cooldown = Math.max(0, cooldown - dt)
      state.pixLastOnsetSerial ??= voice.onset > 0.15 ? voice.onsetSerial - 1 : voice.onsetSerial
      const onset = voice.speechActive && voice.onsetSerial !== state.pixLastOnsetSerial
      if (onset) state.pixLastOnsetSerial = voice.onsetSerial
      const lastIndex = history.at(0)?.i ?? 0
      const amplitude = voice.speechActive ? voiceResponse(voice.level, 0.72) : 0
      // Guests are rare and deliberate: a long cooldown and a loudness gate
      // keep them punctuation rather than decoration.
      if (onset && cooldown === 0 && amplitude > 0.2 && guests.length < 3) {
        guests.push({
          // Snapped to the even sample the columns anchor to (at2 reads
          // lastIndex - parity - 2k): an odd anchor would park the guest half
          // a column off the grid, where its covered set and its drawn cells
          // disagree on alternating samples and the edge columns blink.
          i0: lastIndex - (lastIndex % 2),
          idx: Math.floor(random() * PIX_CHARS.length),
          born: time,
          pop: random() < 0.18,
          phase: timeCyclePhase(time),
          k0: 0
        })
        cooldown = 4.5 + random() * 3.5
      }
      state.pixGuestCooldown = cooldown
      // Anchoring by sample index (not by screen column) is what makes a
      // guest ride the stepped scroll instead of sliding across the tape.
      const covered = new Set<number>()
      for (let c = guests.length - 1; c >= 0; c--) {
        const guest = guests[c]
        guest.k0 = Math.floor((lastIndex - guest.i0) / 2)
        if (guest.k0 > count + 8) {
          guests.splice(c, 1)
          continue
        }
        for (let j = 0; j < 7; j++) covered.add(guest.k0 + j)
      }
      // Sub-step glide quantized to whole pixels: the band drifts in fine 1px
      // ticks instead of 4px column jumps, while cells keep crisp pixel edges.
      const scroll = Math.round(history.halfScroll() * pitch)
      // Low-profile band: the waveform caps at ±2 rows so guests keep their
      // full 7-row height and stand proud of the record they interrupt.
      for (let k = 0; k < count; k++) {
        const smp = history.at2(k)
        if (!smp || covered.has(k)) continue
        // Columns are born under the write head and glide out from behind it
        // (the caret paints over them), so the band always abuts the caret
        // instead of drifting a breathing 2-6px gap away from it.
        const x = w - PAD - 4 - k * pitch - scroll
        // The original's solid crisp cells with only the height distribution
        // reshaped: the smoothed envelope alone saturated the 2-block cap for
        // all normal speech and printed a uniform dark wall. Each sample's
        // frozen, bottom-skewed grain and a strict quantization make
        // sustained speech print mostly medium three-cell columns — the full
        // five-cell stack lands only when loud speech and a high-grain sample
        // line up, and singles carry the quiet tails.
        const wave =
          voiceResponse(smp.v, 0.8) * (0.4 + Math.pow(smp.r, 1.8) * 0.7) * (1 + smp.onset * 0.35)
        const blocks = Math.min(2, Math.round(wave * 1.9))
        const peak = Math.min(2, Math.round(voiceResponse(smp.peak, 0.8) * 3.2))
        // Loudness darkens rather than brightens, and the darkness is
        // deliberately decoupled from the height grain: routing the ink
        // through the grain-damped wave washed the color out, so the mix
        // rides the raw loudness instead — bold, pressed-in ink — while the
        // grain keeps shaping heights and nudges each column's hue a touch
        // along the palette cycle for quiet, frozen color variation.
        const inkDrive = voiceResponse(smp.v, 0.8) * (1 + smp.onset * 0.35)
        const inked = mix(
          cycleColor(palette, smp.phase + (smp.r - 0.5) * 0.24),
          theme.ink,
          Math.min(0.88, 0.3 + inkDrive * 0.5 + (smp.onset > 0.2 ? 0.25 : 0))
        )
        for (let b = -2; b <= 2; b++) {
          const row = Math.abs(b)
          const y = mid + b * 3 - 1
          if (blocks > 0 && row <= blocks) {
            ctx.fillStyle = rgba(inked, 0.96 - row * 0.08)
            ctx.fillRect(x, y, 2, 2)
          } else if (peak > blocks && row === peak && smp.v > 0.02 && smp.onset > 0.25) {
            // The accent tick is a pop, not a stripe: rare (only above
            // columns whose sample recorded a clear syllable attack) but
            // printed solid, so the mark reads instead of shimmering
            ctx.fillStyle = rgba(palette.pop ?? theme.ink, 0.8)
            ctx.fillRect(x, y, 2, 2)
          } else if (row === 0) {
            // The unlit center row keeps the matrix visible through silence
            ctx.fillStyle = rgba(theme.ink, 0.18)
            ctx.fillRect(x, y, 2, 2)
          }
        }
      }
      for (const guest of guests) {
        const sprite = PIX_CHARS[guest.idx]
        const fadeIn = Math.min(1, (time - guest.born) / 0.25)
        for (let j = 0; j < 7; j++) {
          // Sprite columns are laid out right-to-left so the guest faces the
          // same way as the tape it is riding. With i0 even-snapped, k0 IS
          // the guest's exact column for either tape parity, so drawing from
          // it keeps the sprite on the column grid, in lockstep with the 1px
          // glide, and identical to the covered set above.
          const x = w - PAD - 4 - (guest.k0 + 6 - j) * pitch - scroll
          if (x < PAD - 2 || x > w - PAD) continue
          const alpha = 0.88 * fadeIn * Math.max(0.2, Math.min(1, (x - PAD) / 22))
          for (let r = 0; r < 7; r++) {
            if (sprite.rows[r][j] !== 'X') continue
            const col =
              guest.pop || sprite.popAll
                ? (palette.pop ?? theme.ink)
                : mix(cycleColor(palette, guest.phase), theme.ink, 0.4)
            ctx.fillStyle = rgba(col, alpha)
            ctx.fillRect(x, mid + (r - 3) * 3 - 1, 2, 2)
          }
          // A sprite's own accent cells (eyes, and so on) stay accented
          // unless the whole guest is already drawn in the accent
          if (!sprite.pop || guest.pop) continue
          for (const [popColumn, popRow] of sprite.pop) {
            if (popColumn !== j) continue
            ctx.fillStyle = rgba(palette.pop ?? theme.ink, Math.min(1, alpha * 1.1))
            ctx.fillRect(x, mid + (popRow - 3) * 3 - 1, 2, 2)
          }
        }
      }
      // The write head is a blinking pop cursor whose height tracks the live
      // voice — a cell-stepped cousin of the terminal caret.
      const on = Math.floor(time * 2.6) % 2 === 0
      const headAmplitude = voice.speechActive ? voiceResponse(voice.level, 0.8) : 0
      const headBlocks = Math.max(1, Math.round(headAmplitude * 2) + 1)
      for (let b = -headBlocks + 1; b < headBlocks; b++) {
        ctx.fillStyle = rgba(
          palette.pop ?? palette.hot,
          Math.max(0.15, (on ? 0.9 : 0.5) - Math.abs(b) * 0.15)
        )
        ctx.fillRect(w - PAD - 4, mid + b * 3 - 1, 2, 2)
      }
    }
  }
]

export const getStyle = (id: VisualizerStyleId): VisualizerStyle =>
  VISUALIZER_STYLES.find((s) => s.id === id) ?? VISUALIZER_STYLES[0]

/**
 * Canned looping "voice" used by style-picker previews, so thumbnails stay
 * alive even when the user isn't speaking. Deterministic ~3.6s loop of
 * syllable bursts followed by a pause, with the same attack/decay smoothing
 * as the live level.
 */
export class DemoVoice {
  private t = 0
  private level = 0
  private peak = 0
  private onset = 0
  private onsetSerial = 0
  private previousLevel = 0
  private onsetCooldown = 0

  /**
   * Seconds until the loop's next strong opening — 0 when the loop is
   * already within the first `strongSeconds` of its 3.6s cycle. The
   * modulation peaks as each loop starts and softens after about a second,
   * so preview canvases skip this gap when a hover resumes them and answer
   * with a full burst instead of a faint murmur or the silent tail. The
   * expanded tape passes the whole 2.4s speech segment as strong, since
   * skipping mid-speech would visibly jump its scrolled record.
   */
  secondsUntilNextBurst(strongSeconds = 1): number {
    const c = this.t % 3.6
    return c < strongSeconds ? 0 : 3.6 - c
  }

  /** Advance the loop and return the same feature shape used by live audio. */
  advance(dt: number): VoiceFeatures {
    this.t += dt
    const c = this.t % 3.6
    let target = 0
    if (c < 2.4) {
      const syl = Math.pow(Math.max(0, Math.sin(c * 11)), 0.8)
      const mod = 0.55 + 0.45 * Math.sin(c * 2.3 + 1)
      target = (0.25 + 0.75 * syl) * mod
    }
    this.level +=
      target > this.level
        ? (target - this.level) * Math.min(1, dt * 22)
        : (target - this.level) * Math.min(1, dt * 7)
    this.onsetCooldown = Math.max(0, this.onsetCooldown - dt)
    this.onset *= Math.exp(-dt / 0.1)
    const rise = this.level - this.previousLevel
    if (this.level > 0.14 && rise > 0.035 && this.onsetCooldown === 0) {
      this.onset = Math.min(1, 0.45 + rise * 6)
      this.onsetSerial++
      this.onsetCooldown = 0.075
    }
    this.previousLevel = this.level
    this.peak = Math.max(this.level, this.peak * Math.exp(-dt / 0.65))

    const low = 0.24 + 0.07 * Math.sin(this.t * 1.4)
    const mid = 0.55 + 0.08 * Math.sin(this.t * 0.9 + 1.2)
    const high = 0.21 + 0.06 * Math.sin(this.t * 1.8 + 2.4)
    const total = low + mid + high
    return {
      level: this.level,
      peak: this.peak,
      onset: this.onset,
      onsetSerial: this.onsetSerial,
      speechActive: this.level >= 0.045,
      low: low / total,
      mid: mid / total,
      high: high / total
    }
  }
}
