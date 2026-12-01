import { classicLoaderBarPulse } from './loaderCore'
import type { ClassicSeedBar } from './loaderCore'
import {
  BAR_WIDTH,
  SLOT_COUNT,
  SLOT_SPAN,
  WAVE_WIDTH,
  PIX_CAP,
  PIX_CHARS,
  PIX_CHAR_HOLD,
  drawBraidCompactWeave,
  drawStitchesCompactWeave,
  clamp01,
  cycleColor,
  jitter,
  mix,
  printedInk,
  rgba,
  timeCyclePhase,
  voiceResponse
} from './visualizerCore'
import type { DrawEnv, RGB, StyleRuntimeState, VisualizerStyleId } from './visualizerCore'

// Slot geometry lives in visualizerCore (shared with the compact loading
// morphs); re-exported here for existing consumers of this module.
export { BAR_WIDTH, SLOT_COUNT, SLOT_SPAN, WAVE_WIDTH } from './visualizerCore'
const SHAPE = [0.52, 0.7, 0.88, 1, 0.88, 0.7, 0.52] as const

const compactColor = (env: DrawEnv, index: number): RGB => {
  const { palette, voice, time } = env
  if (index === 3 && voice.onset > 0.18) {
    return palette.pop ?? printedInk(palette)
  }
  return cycleColor(palette, timeCyclePhase(time) + (index - 3) * 0.012)
}

const compactLevels = (env: DrawEnv, state: StyleRuntimeState): number[] => {
  const { voice, time, dt } = env
  const levels = (state.compactLevels ??= Array.from({ length: SLOT_COUNT }, () => 0))
  if (dt <= 0) return levels

  const amplitude = voice.speechActive ? voiceResponse(voice.level, 0.72) : 0
  const bands = [voice.low, voice.low, voice.mid, voice.mid, voice.mid, voice.high, voice.high]
  for (let i = 0; i < SLOT_COUNT; i++) {
    // The slots stay in place. Voice level supplies the envelope while broad
    // frequency balance and a very small phase offset keep adjacent marks
    // from rising as one rigid block.
    const texture = 0.78 + bands[i] * 0.16 + Math.sin(time * 7.2 + i * 1.17) * 0.06
    const onsetLift = voice.onset * (i === 3 ? 0.28 : i === 2 || i === 4 ? 0.12 : 0.04)
    const target = Math.min(1, amplitude * SHAPE[i] * texture + onsetLift)
    const followSeconds = target > levels[i] ? 0.055 : 0.19
    levels[i] += (target - levels[i]) * (1 - Math.exp(-dt / followSeconds))
    if (levels[i] < 0.002) levels[i] = 0
  }
  return levels
}

/**
 * The collapsed Classic meter speaks the same articulation the loader does:
 * a fixed set of bar forms cycling on a syllable-like attack, scaled by the
 * live voice envelope. The seeds are deterministic and never change, so the
 * meter and the loader it morphs into are literally the same instrument —
 * only the thing driving it (the voice, then the clock) changes hands.
 */
const SPEAK_SEEDS: ClassicSeedBar[] = Array.from({ length: SLOT_COUNT }, (_, i) => ({
  amp: 0.5 + 0.5 * jitter(i),
  accent: 0,
  pop: false,
  secondary: false,
  phaseOffset: 0
}))

const drawClassicSpeak = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  mid: number,
  env: DrawEnv,
  state: StyleRuntimeState
): void => {
  // No guide hairline: the bars articulate around the center on their own,
  // and a line through them reads as a second, competing mark.
  const left = cx - WAVE_WIDTH / 2
  const amplitude = env.voice.speechActive ? voiceResponse(env.voice.level, 0.72) : 0
  // A fast attack and a slower release: the meter answers a syllable
  // immediately but keeps speaking through the gaps inside a word.
  let speak = state.compactSpeakAmp ?? 0
  if (env.dt > 0) {
    const followSeconds = amplitude > speak ? 0.06 : 0.22
    speak += (amplitude - speak) * (1 - Math.exp(-env.dt / followSeconds))
  }
  state.compactSpeakAmp = speak
  for (let i = 0; i < SLOT_COUNT; i++) {
    const pulse = classicLoaderBarPulse(SPEAK_SEEDS, i, env.time)
    const v = pulse.amp * speak
    const active = v > 0.03
    const height = active ? Math.max(3, Math.min(16, v * 17)) : 2.4
    ctx.fillStyle = active
      ? rgba(compactColor(env, i), 0.5 + Math.min(0.5, v * 0.5) + pulse.glow * 0.15)
      : rgba(env.theme.faint, 0.3)
    ctx.beginPath()
    ctx.roundRect(left + i * SLOT_SPAN, mid - height / 2, BAR_WIDTH, height, BAR_WIDTH / 2)
    ctx.fill()
  }
}

// The weave itself lives in visualizerCore (drawBraidCompactWeave) so the
// collapsed loading morph can open on this exact frame.
const drawBraid = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  h: number,
  env: DrawEnv,
  levels: number[]
): void => {
  drawBraidCompactWeave(ctx, cx, h, levels, env.palette, env.time)
}

/**
 * Stitches: the weave as discrete dots rather than drawn threads. The dots
 * themselves live in visualizerCore (drawStitchesCompactWeave) so the
 * collapsed loading morph can open on this exact frame.
 */
const drawStitches = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  h: number,
  env: DrawEnv,
  levels: number[]
): void => {
  drawStitchesCompactWeave(ctx, cx, h, levels, env.palette, env.time)
}

/**
 * Pixel: an inked LED meter on 2px cells. Loudness darkens the ink instead of
 * only raising the level, each syllable strikes its loudest column extra dark,
 * and the per-column caps (1-2-3-3-3-2-1) shape the meter into a mouth so it
 * never goes bushy at the outer columns. Strong syllables briefly resolve the
 * whole matrix into one of the pixel guests.
 */
const drawPixelMeter = (
  ctx: CanvasRenderingContext2D,
  cx: number,
  mid: number,
  env: DrawEnv,
  state: StyleRuntimeState,
  levels: number[]
): void => {
  const { palette, theme, voice, time, dt, random } = env
  const amplitude = voice.speechActive ? voiceResponse(voice.level, 0.74) : 0
  let follow = state.compactPixAmp ?? 0
  const peaks = (state.compactPixPeak ??= Array.from({ length: SLOT_COUNT }, () => 0))
  const inks = (state.compactPixInk ??= Array.from({ length: SLOT_COUNT }, () => 0))
  // Open on a cooled-down clock so a guest never greets the very first word
  let cooldown = state.compactPixCooldown ?? 2.5 + random() * 2.5
  let hold = state.compactPixHold ?? 0
  state.compactPixIdx ??= 0
  if (dt > 0) {
    const followSeconds = amplitude > follow ? 0.1 : 0.35
    follow += (amplitude - follow) * (1 - Math.exp(-dt / followSeconds))
    cooldown = Math.max(0, cooldown - dt)
    hold = Math.max(0, hold - dt)
    for (let i = 0; i < SLOT_COUNT; i++) inks[i] *= Math.exp(-dt * 3.2)
  }
  state.compactPixLastOnsetSerial ??= voice.onset > 0.15 ? voice.onsetSerial - 1 : voice.onsetSerial
  const onset = voice.speechActive && voice.onsetSerial !== state.compactPixLastOnsetSerial
  if (onset) {
    state.compactPixLastOnsetSerial = voice.onsetSerial
    let loudest = 0
    for (let i = 1; i < SLOT_COUNT; i++) if (levels[i] > levels[loudest]) loudest = i
    inks[loudest] = Math.min(1, 0.5 + amplitude * 0.6)
    if (hold === 0 && cooldown === 0 && amplitude > 0.2) {
      hold = PIX_CHAR_HOLD
      state.compactPixIdx = Math.floor(random() * PIX_CHARS.length)
      cooldown = 5 + random() * 4
    }
  }
  state.compactPixAmp = follow
  state.compactPixCooldown = cooldown
  state.compactPixHold = hold

  // The guest crossfades in and out over the same short window at both ends,
  // so it resolves out of the meter and dissolves back into it.
  const guestMix = hold > 0 ? clamp01(Math.min((PIX_CHAR_HOLD - hold) / 0.16, hold / 0.16, 1)) : 0
  const sprite = PIX_CHARS[state.compactPixIdx]
  const left = cx - 13
  for (let i = 0; i < SLOT_COUNT; i++) {
    const cap = PIX_CAP[i]
    const blocks = Math.min(cap, Math.round(levels[i] * (cap + 1.5)))
    if (dt > 0) peaks[i] = Math.max(blocks, peaks[i] - dt * 5)
    const peak = Math.min(cap, Math.round(peaks[i]))
    for (let b = -3; b <= 3; b++) {
      const row = Math.abs(b)
      const x = left + i * 4
      const y = mid + b * 3 - 1
      let col = theme.ink
      let alpha = 0.09
      if (blocks > 0 && row <= blocks) {
        col = mix(
          cycleColor(palette, timeCyclePhase(time) + i * 0.02),
          theme.ink,
          Math.min(0.85, 0.25 + levels[i] * 0.35 + inks[i] * 0.4)
        )
        alpha = row <= 1 ? 0.96 : 0.96 - (row - 1) * 0.14
      } else if (peak > blocks && row === peak) {
        // The falling peak dot is the one accent-colored cell in the meter
        col = palette.pop ?? theme.ink
        alpha = 0.85
      } else if (row === 0) {
        alpha = 0.28
      }
      ctx.fillStyle = rgba(col, alpha * (1 - guestMix) + 0.09 * guestMix)
      ctx.fillRect(x, y, 2, 2)
      if (guestMix > 0 && sprite.rows[b + 3][i] === 'X') {
        const guestCol = sprite.popAll
          ? (palette.pop ?? theme.ink)
          : mix(cycleColor(palette, timeCyclePhase(time) + i * 0.02), theme.ink, 0.4)
        ctx.fillStyle = rgba(guestCol, 0.94 * guestMix * (0.6 + 0.4 * follow))
        ctx.fillRect(x, y, 2, 2)
      }
    }
  }
  if (guestMix > 0 && sprite.pop) {
    for (const [popColumn, popRow] of sprite.pop) {
      ctx.fillStyle = rgba(palette.pop ?? theme.ink, 0.9 * guestMix * (0.6 + 0.4 * follow))
      ctx.fillRect(left + popColumn * 4, mid + (popRow - 3) * 3 - 1, 2, 2)
    }
  }
}

/**
 * Draw a stationary, centered amplitude meter for the 32px collapsed slot.
 * It keeps the selected style's marks and palette but never advances content
 * horizontally, so quiet and speech read like a familiar live audio wave.
 */
export const drawCompactVisualizer = (
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  env: DrawEnv,
  state: StyleRuntimeState,
  styleId: VisualizerStyleId
): void => {
  const cx = w / 2
  const mid = h / 2
  // Every retained style runs the shared envelope first so collapsed loading
  // morphs can settle the frozen meter without a jump.
  const levels = compactLevels(env, state)

  switch (styleId as string) {
    case 'braid':
      drawBraid(ctx, cx, h, env, levels)
      break
    case 'stitches':
      drawStitches(ctx, cx, h, env, levels)
      break
    case 'pixel':
      drawPixelMeter(ctx, cx, mid, env, state, levels)
      break
    default:
      drawClassicSpeak(ctx, cx, mid, env, state)
  }
}
