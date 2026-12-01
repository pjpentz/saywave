// transitionCore.ts
// Morph renderers that carry the live recording visualizer into its companion
// processing loader. Each transition starts from the tape's final frame (via
// the handoff snapshot) and eases every element toward the loader's steady
// state, so at progress 1 the frame is exactly what loaderCore draws next.
//
// Source-side math mirrors the style renderers in visualizerCore and
// target-side math mirrors loaderCore — both ends must stay in lockstep with
// those files or the seams reappear.

import {
  CLASSIC_HEIGHT_GAIN,
  CLASSIC_SILENCE_LEVEL,
  CLASSIC_HEIGHT_RATIO,
  CLASSIC_TAPE_SPAN,
  CLASSIC_BAR_WIDTH,
  BRAID_STRANDS,
  TAPE_PAD,
  TAPE_SPAN,
  braidDuoColor,
  braidStrandColor,
  braidStrandPoints,
  classicAccentMix,
  classicAgeFade,
  classicBarAmplitude,
  classicPopMark,
  classicSecondaryMark,
  PIX_CHARS,
  STITCHES_HEIGHT_RATIO,
  cycleColor,
  getStyle,
  mix,
  printedInk,
  rgba,
  stitchesAgeFade,
  stitchesAmplitude,
  voiceResponse
} from './visualizerCore'
import type { PixTapeGuest, RGB, VisualizerStyleId } from './visualizerCore'
import {
  CLASSIC_SCANNER_PERIOD,
  CLASSIC_SCANNER_RADIUS,
  braidLoaderStrandY,
  drawBraidLoader,
  drawPixelParadeLoader,
  drawPixParadeGuest,
  drawStitchRibbonLoader,
  driftPhase,
  pixParadeGuestFrame,
  stitchRibbonDots
} from './loaderCore'
import type { LoaderEnv, LoaderRuntimeState } from './loaderCore'
import type { VisualizerHandoff } from './visualizerHandoff'

/** Seconds the morph takes before the steady loader takes over */
export const TRANSITION_DURATION = 0.7

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const clamp01 = (t: number): number => Math.max(0, Math.min(1, t))

export type TransitionDraw = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  env: LoaderEnv,
  state: LoaderRuntimeState,
  snap: VisualizerHandoff,
  /**
   * Linear morph time 0..1 — 0 is the tape's final frame, 1 the loader's
   * steady state. Each transition applies its own easing so motion that
   * continues from the tape can decelerate instead of restarting.
   */
  t: number
) => void

/**
 * Classic → the tape stops being read and starts being scanned: every bar
 * stays exactly where the tape left it and settles in place onto the dotted
 * silence timeline, oldest first, while the scanner's sweep begins waking the
 * dots it passes. Nothing slides, so the take's own shape is still legible
 * for the first half of the morph.
 */
const classicScannerTransition: TransitionDraw = (ctx, w, h, env, _state, snap, t) => {
  const mid = h / 2
  const { palette, theme } = env
  const history = snap.history
  // Half-rate read plus the tape's frozen sub-step scroll, mirroring the
  // Classic renderer exactly, so the first frame is pixel-identical to its last
  const scroll = history.halfScroll() * CLASSIC_TAPE_SPAN
  const capacity = Math.floor((w - TAPE_PAD * 2) / CLASSIC_TAPE_SPAN)
  const n = Math.min(history.halfCount(), capacity)

  // The baseline stays where the tape drew it and simply fades
  ctx.fillStyle = rgba(palette.cycle[0], 0.08 * (1 - easeInOutCubic(t)))
  ctx.fillRect(TAPE_PAD, mid - 0.5, w - TAPE_PAD * 2, 1)

  const sweep = ((env.time / CLASSIC_SCANNER_PERIOD) % 1) * (capacity + 8) - 4
  for (let k = 0; k < capacity; k++) {
    const x = w - TAPE_PAD - CLASSIC_BAR_WIDTH - k * CLASSIC_TAPE_SPAN - scroll
    if (x < TAPE_PAD - 2) continue
    const smp = history.at2(k)
    // Older bars hand over first, so the tape calms from the far end inward
    // rather than the whole row dropping at once
    const settle = easeInOutCubic(clamp01(t * 1.5 - (k / capacity) * 0.5))
    let srcH = 1.8
    let srcCol = theme.faint
    let srcA = 0.24
    if (smp && smp.v >= CLASSIC_SILENCE_LEVEL) {
      const amplitude = classicBarAmplitude(smp)
      srcH = Math.max(3, Math.min(h * CLASSIC_HEIGHT_RATIO, amplitude * h * CLASSIC_HEIGHT_GAIN))
      const accent = classicAccentMix(smp)
      srcCol = classicPopMark(smp)
        ? (palette.pop ?? cycleColor(palette, smp.phase + 1 / 3))
        : accent > 0
          ? mix(cycleColor(palette, smp.phase), printedInk(palette), accent)
          : classicSecondaryMark(smp)
            ? palette.cycle[2]
            : cycleColor(palette, smp.phase)
      srcA = (0.45 + smp.v * 0.55) * classicAgeFade(k / Math.max(1, n))
    }
    // The sweep is indexed off the loader's fixed slot grid, not the tape's
    // scrolled one, so it is already running on the steady loader's clock
    const ki = (x - TAPE_PAD) / CLASSIC_TAPE_SPAN
    const glow = Math.pow(Math.max(0, 1 - Math.abs(ki - sweep) / 6), 1.6) * settle
    const inkCol = cycleColor(palette, driftPhase(env.colorTime, (ki - capacity / 2) * 0.004))
    const tgtCol = mix(theme.faint, inkCol, 0.25 + glow * 0.75)
    const bh = lerp(srcH, 1.8 + glow * 6.5, settle)
    ctx.fillStyle = rgba(mix(srcCol, tgtCol, settle), lerp(srcA, 0.26 + glow * 0.62, settle))
    ctx.beginPath()
    ctx.roundRect(x, mid - bh / 2, CLASSIC_BAR_WIDTH, bh, CLASSIC_SCANNER_RADIUS)
    ctx.fill()
  }
}

/**
 * Braid hands its recorded tape to the breathing weave by transforming, not
 * crossfading: every strand vertex eases from its frozen tape position onto
 * the loader's full-width curve at the same x, the gradient relaxes into the
 * loader's uniform ink, and the head dots melt away. The endpoints still call
 * the real renderers, so at 0 the frame is exactly the tape's last frame and
 * at 1 exactly the steady loader.
 */
const braidTransition: TransitionDraw = (ctx, w, h, env, _state, snap, t) => {
  const progress = easeInOutCubic(t)
  if (progress <= 0) {
    getStyle('braid').draw(
      ctx,
      w,
      h,
      {
        history: snap.history,
        voice: snap.voice,
        time: snap.time,
        dt: 0,
        tapeSpeed: 0,
        isPreview: false,
        random: Math.random,
        palette: env.palette,
        theme: env.theme,
        reducedMotion: env.reducedMotion
      },
      snap.runtime
    )
    return
  }
  if (progress >= 1) {
    drawBraidLoader(ctx, w, h, env, _state)
    return
  }

  const mid = h / 2
  // Too short a take leaves no weave to carry — breathe the loader in alone
  if (braidStrandPoints(snap.history, snap.voice, w, h, 0).length < 3) {
    ctx.save()
    ctx.globalAlpha *= progress
    drawBraidLoader(ctx, w, h, env, _state)
    ctx.restore()
    return
  }

  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.5
  for (let strand = 0; strand < BRAID_STRANDS; strand++) {
    const src = braidStrandPoints(snap.history, snap.voice, w, h, strand)
    const strandCol = braidDuoColor(env.palette, strand)
    // Where the take was too short to reach the left edge, the loader's
    // full-width row fades in on its own ahead of the recorded strand.
    if (src[0].x > TAPE_PAD + TAPE_SPAN) {
      ctx.strokeStyle = rgba(strandCol, 0.85 * progress)
      ctx.beginPath()
      for (let x = TAPE_PAD; x < src[0].x; x += TAPE_SPAN) {
        const y = braidLoaderStrandY(x, w, mid, strand, env.time)
        if (x === TAPE_PAD) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.lineTo(
        src[0].x,
        lerp(src[0].y, braidLoaderStrandY(src[0].x, w, mid, strand, env.time), progress)
      )
      ctx.stroke()
    }
    const pts = src.map((pt) => ({
      x: pt.x,
      y: lerp(pt.y, braidLoaderStrandY(pt.x, w, mid, strand, env.time), progress)
    }))
    const grad = ctx.createLinearGradient(TAPE_PAD, 0, w - TAPE_PAD, 0)
    grad.addColorStop(0, rgba(strandCol, lerp(0, 0.85, progress)))
    grad.addColorStop(0.35, rgba(strandCol, lerp(0.4, 0.85, progress)))
    grad.addColorStop(1, rgba(strandCol, lerp(0.9, 0.85, progress)))
    ctx.strokeStyle = grad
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
    ctx.fillStyle = rgba(strandCol, 0.95 * (1 - progress))
    ctx.beginPath()
    ctx.arc(head.x, head.y, 2, 0, 7)
    ctx.fill()
  }
}

/**
 * Stitches → the ribbon: every recorded stitch (mirroring the live tape's
 * marks exactly — the every-other-column read, radii, fades, and head
 * stitches) eases onto its nearest ribbon stitch on the same seam, while
 * ribbon stitches the take never reached fade in on their own. At progress 0
 * the frame is the tape's own and at progress 1 exactly the steady loader's.
 */
const stitchRibbonTransition: TransitionDraw = (ctx, w, h, env, state, snap, t) => {
  const p = easeInOutCubic(t)
  if (p <= 0) {
    getStyle('stitches').draw(
      ctx,
      w,
      h,
      {
        history: snap.history,
        voice: snap.voice,
        time: snap.time,
        dt: 0,
        tapeSpeed: 0,
        isPreview: false,
        random: Math.random,
        palette: env.palette,
        theme: env.theme,
        reducedMotion: env.reducedMotion
      },
      snap.runtime
    )
    return
  }
  if (p >= 1) {
    drawStitchRibbonLoader(ctx, w, h, env, state)
    return
  }
  const start = (state.stitchRibbonStart ??= env.time)
  const mid = h / 2
  const history = snap.history
  const n = history.barCount(w)
  for (let strand = 0; strand < 3; strand++) {
    const col = braidStrandColor(env.palette, strand)
    const ribbon = stitchRibbonDots(w, h, env.time, env.time - start, strand)
    const covered = ribbon.map(() => false)
    const morphDot = (sx: number, sy: number, sr: number, sa: number): void => {
      let ti = 0
      let best = Infinity
      for (let i = 0; i < ribbon.length; i++) {
        const dist = Math.abs(ribbon[i].x - sx)
        if (dist < best) {
          best = dist
          ti = i
        }
      }
      covered[ti] = true
      const target = ribbon[ti]
      ctx.fillStyle = rgba(col, lerp(sa, target.alpha, p))
      ctx.beginPath()
      ctx.arc(lerp(sx, target.x, p), lerp(sy, target.y, p), lerp(sr, target.r, p), 0, 7)
      ctx.fill()
    }
    if (n >= 6) {
      for (let k = n - 1; k >= 0; k -= 2) {
        const smp = history.at(k)
        if (!smp) continue
        const amplitude = stitchesAmplitude(smp.v)
        morphDot(
          w - TAPE_PAD - k * TAPE_SPAN,
          mid + Math.sin(smp.i * 0.42 + strand * 2.094) * amplitude * h * STITCHES_HEIGHT_RATIO,
          1.15 + amplitude * 0.5,
          stitchesAgeFade(k / n) * 0.9
        )
      }
      const head = history.at(0)
      if (head) {
        morphDot(
          w - TAPE_PAD,
          mid +
            Math.sin(head.i * 0.42 + strand * 2.094) *
              stitchesAmplitude(head.v) *
              h *
              STITCHES_HEIGHT_RATIO,
          2,
          0.95
        )
      }
    }
    for (let i = 0; i < ribbon.length; i++) {
      if (covered[i]) continue
      ctx.fillStyle = rgba(col, ribbon[i].alpha * p)
      ctx.beginPath()
      ctx.arc(ribbon[i].x, ribbon[i].y, ribbon[i].r, 0, 7)
      ctx.fill()
    }
  }
}

/**
 * Pixel → the record settles into the parade's idle matrix: every column's
 * cells ease in place toward the dim grid (older columns leading), the take's
 * own stamped guests and the caret melt away, and the parade's dancing guest
 * resolves over the settling record. At 0 the frame is the ticker's own; at 1
 * exactly the steady parade — the ≤4px lattice re-alignment at handover
 * happens on a uniform faint grid, below visibility.
 */
const pixelParadeTransition: TransitionDraw = (ctx, w, h, env, state, snap, t) => {
  const p = easeInOutCubic(t)
  if (p <= 0) {
    getStyle('pixel').draw(
      ctx,
      w,
      h,
      {
        history: snap.history,
        voice: snap.voice,
        time: snap.time,
        dt: 0,
        tapeSpeed: 0,
        isPreview: false,
        random: Math.random,
        palette: env.palette,
        theme: env.theme,
        reducedMotion: env.reducedMotion
      },
      snap.runtime
    )
    return
  }
  if (p >= 1) {
    drawPixelParadeLoader(ctx, w, h, env, state)
    return
  }

  const mid = h / 2
  const pitch = 4
  const history = snap.history
  const count = Math.min(history.halfCount(), Math.floor((w - TAPE_PAD * 2 - 8) / pitch))
  const scroll = Math.round(history.halfScroll() * pitch)
  const lastIndex = history.at(0)?.i ?? 0
  // Columns hidden under the take's stamped guests carried no record cells
  const guests = snap.runtime.pixGuests ?? []
  const covered = new Set<number>()
  for (const guest of guests) {
    const k0 = Math.floor((lastIndex - guest.i0) / 2)
    for (let j = 0; j < 7; j++) covered.add(k0 + j)
  }
  // If the take ended with a character fully on the tape, adopt it: instead
  // of melting away it slides onto the parade's dance floor and becomes the
  // loader's opening guest. Everything here reads only the frozen snapshot,
  // so the same guest is chosen (or none) on every frame of the morph.
  const guestLeftX = (guest: PixTapeGuest): number =>
    w - TAPE_PAD - 4 - (Math.floor((lastIndex - guest.i0) / 2) + 6) * pitch - scroll
  let adopted: PixTapeGuest | undefined
  for (const guest of guests) {
    const leftX = guestLeftX(guest)
    if (leftX < TAPE_PAD - 2) continue
    // Of the visible characters, take the one with the shortest walk to the
    // parade's floor so the slide stays gentle
    if (!adopted || Math.abs(leftX + 13 - w / 2) < Math.abs(guestLeftX(adopted) + 13 - w / 2))
      adopted = guest
  }
  if (adopted) {
    // Seed the parade so the loader opens on this character, already resolved
    state.pixParadeStart ??= env.time
    state.pixParadeFirst ??= adopted.idx
  }
  for (let gk = -2; gk <= count + 2; gk++) {
    // Mirrors the renderer's caret-abutting band: columns anchor one pitch
    // right of the old base, born under the write head
    const x = w - TAPE_PAD - 4 - gk * pitch - scroll
    if (x < TAPE_PAD - 2 || x > w - TAPE_PAD) continue
    const smp = gk >= 0 && gk < count && !covered.has(gk) ? history.at2(gk) : undefined
    const settle = easeInOutCubic(clamp01(t * 1.5 - (gk / Math.max(1, count)) * 0.5))
    let blocks = 0
    let peak = 0
    let inked: RGB = env.theme.ink
    let onsetTick = false
    if (smp) {
      // Mirrors the Pixel renderer's bold-ink column math exactly: grain
      // shapes heights and nudges hue, raw loudness drives the darkness
      const wave =
        voiceResponse(smp.v, 0.8) * (0.4 + Math.pow(smp.r, 1.8) * 0.7) * (1 + smp.onset * 0.35)
      blocks = Math.min(2, Math.round(wave * 1.9))
      peak = Math.min(2, Math.round(voiceResponse(smp.peak, 0.8) * 3.2))
      const inkDrive = voiceResponse(smp.v, 0.8) * (1 + smp.onset * 0.35)
      inked = mix(
        cycleColor(env.palette, smp.phase + (smp.r - 0.5) * 0.24),
        env.theme.ink,
        Math.min(0.88, 0.3 + inkDrive * 0.5 + (smp.onset > 0.2 ? 0.25 : 0))
      )
      onsetTick = smp.v > 0.02 && smp.onset > 0.25
    }
    for (let b = -3; b <= 3; b++) {
      const row = Math.abs(b)
      const y = mid + b * 3 - 1
      let srcAlpha = 0
      let srcCol: RGB = env.theme.ink
      if (smp && blocks > 0 && row <= blocks && row <= 2) {
        srcAlpha = 0.96 - row * 0.08
        srcCol = inked
      } else if (smp && peak > blocks && row === peak && onsetTick) {
        srcAlpha = 0.8
        srcCol = env.palette.pop ?? env.theme.ink
      } else if (row === 0) {
        srcAlpha = 0.18
      }
      const alpha = lerp(srcAlpha, row === 0 ? 0.2 : 0.08, settle)
      if (alpha <= 0.01) continue
      ctx.fillStyle = rgba(mix(srcCol, env.theme.ink, settle), alpha)
      ctx.fillRect(x, y, 2, 2)
    }
  }
  // The take's own remaining guests and the write-head caret melt away
  ctx.save()
  ctx.globalAlpha *= 1 - p
  for (const guest of guests) {
    if (guest === adopted) continue
    const sprite = PIX_CHARS[guest.idx]
    // Same even-anchored column math as the renderer: k0 is the guest's exact
    // column, so the melting sprite sits precisely where the take drew it
    const k0 = Math.floor((lastIndex - guest.i0) / 2)
    // A guest still fading in when the take stopped melts from its frozen
    // partial opacity, not from full — matching the renderer's last frame
    const born = Math.min(1, (snap.time - guest.born) / 0.25)
    for (let j = 0; j < 7; j++) {
      const gx = w - TAPE_PAD - 4 - (k0 + 6 - j) * pitch - scroll
      if (gx < TAPE_PAD - 2 || gx > w - TAPE_PAD) continue
      const alpha = 0.88 * born * Math.max(0.2, Math.min(1, (gx - TAPE_PAD) / 22))
      for (let r = 0; r < 7; r++) {
        if (sprite.rows[r][j] !== 'X') continue
        const col =
          guest.pop || sprite.popAll
            ? (env.palette.pop ?? env.theme.ink)
            : mix(cycleColor(env.palette, guest.phase), env.theme.ink, 0.4)
        ctx.fillStyle = rgba(col, alpha)
        ctx.fillRect(gx, mid + (r - 3) * 3 - 1, 2, 2)
      }
      if (!sprite.pop || guest.pop) continue
      for (const [popColumn, popRow] of sprite.pop) {
        if (popColumn !== j) continue
        ctx.fillStyle = rgba(env.palette.pop ?? env.theme.ink, Math.min(1, alpha * 1.1))
        ctx.fillRect(gx, mid + (popRow - 3) * 3 - 1, 2, 2)
      }
    }
  }
  const caretOn = Math.floor(env.time * 2.6) % 2 === 0
  const headAmplitude = snap.voice.speechActive ? voiceResponse(snap.voice.level, 0.8) : 0
  const headBlocks = Math.max(1, Math.round(headAmplitude * 2) + 1)
  for (let b = -headBlocks + 1; b < headBlocks; b++) {
    ctx.fillStyle = rgba(
      env.palette.pop ?? env.palette.hot,
      Math.max(0.15, (caretOn ? 0.9 : 0.5) - Math.abs(b) * 0.15)
    )
    ctx.fillRect(w - TAPE_PAD - 4, mid + b * 3 - 1, 2, 2)
  }
  ctx.restore()
  if (adopted) {
    // The adopted character walks from its tape spot onto the dance floor,
    // its printed take ink easing into the parade's drifting hues and its
    // static accents handing over to the beat-gated blink. At 1 this is
    // cell-for-cell the seeded loader's own guest, so the handover is silent.
    const frame = pixParadeGuestFrame(env, w / 2, state)
    const sprite = PIX_CHARS[adopted.idx]
    const born = Math.min(1, (snap.time - adopted.born) / 0.25)
    const slideX = lerp(guestLeftX(adopted), frame.gx, p)
    for (let j = 0; j < 7; j++) {
      const cellX = slideX + j * pitch
      const takeAlpha = 0.88 * born * Math.max(0.2, Math.min(1, (cellX - TAPE_PAD) / 22))
      const alpha = lerp(takeAlpha, 0.84 * frame.m, p)
      for (let r = 0; r < 7; r++) {
        if (sprite.rows[r][j] !== 'X') continue
        const takeCol =
          adopted.pop || sprite.popAll
            ? (env.palette.pop ?? env.theme.ink)
            : mix(cycleColor(env.palette, adopted.phase), env.theme.ink, 0.4)
        const paradeCol = sprite.popAll
          ? (env.palette.pop ?? env.theme.ink)
          : mix(cycleColor(env.palette, driftPhase(env.colorTime, j * 0.02)), env.theme.ink, 0.35)
        ctx.fillStyle = rgba(mix(takeCol, paradeCol, p), alpha)
        ctx.fillRect(cellX, mid + (r - 3) * 3 - 1, 2, 2)
      }
      if (!sprite.pop) continue
      const takeEye = adopted.pop ? 0 : Math.min(1, takeAlpha * 1.1)
      const paradeEye = frame.eyesOn ? 0.9 * frame.m : 0
      const eyeAlpha = lerp(takeEye, paradeEye, p)
      if (eyeAlpha <= 0.01) continue
      for (const [popColumn, popRow] of sprite.pop) {
        if (popColumn !== j) continue
        ctx.fillStyle = rgba(env.palette.pop ?? env.theme.ink, eyeAlpha)
        ctx.fillRect(cellX, mid + (popRow - 3) * 3 - 1, 2, 2)
      }
    }
  } else {
    // No character on the tape: the parade's guest resolves over the
    // settling record as before
    drawPixParadeGuest(ctx, env, w / 2, mid, p, state)
  }
}

const TRANSITIONS: Record<VisualizerStyleId, TransitionDraw> = {
  classicTape: classicScannerTransition,
  braid: braidTransition,
  stitches: stitchRibbonTransition,
  pixel: pixelParadeTransition
}

export const getTransition = (id: VisualizerStyleId): TransitionDraw => TRANSITIONS[id]
