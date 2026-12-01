import assert from 'node:assert/strict'
import test from 'node:test'

import { OVERLAY_VISUALIZER_ROSTER } from '../src/common/overlayAppearance.ts'
import { VISUALIZER_STYLE_IDS } from '../src/common/types/visualizer.ts'
import {
  DemoVoice,
  getPaletteVariant,
  getStyle,
  TAPE_STEP,
  TapeHistory,
  THEME_TOKENS
} from '../src/renderer/components/functional/visualizer/visualizerCore.ts'
import { drawCompactVisualizer } from '../src/renderer/components/functional/visualizer/compactVisualizerCore.ts'
import {
  getCompactLoader,
  getLoader
} from '../src/renderer/components/functional/visualizer/loaderCore.ts'
import { getTransition } from '../src/renderer/components/functional/visualizer/transitionCore.ts'
import type { VoiceFeatures } from '../src/common/voiceFeatures.ts'

interface RecordedOperation {
  name: string
  args: unknown[]
}

class RecordedCanvasContext {
  readonly operations: RecordedOperation[] = []
  private alpha = 1

  set fillStyle(value: string | CanvasGradient) {
    this.record('fillStyle', value instanceof RecordedGradient ? value.operations : value)
  }

  set strokeStyle(value: string | CanvasGradient) {
    this.record('strokeStyle', value instanceof RecordedGradient ? value.operations : value)
  }

  set lineCap(value: CanvasLineCap) {
    this.record('lineCap', value)
  }

  set lineJoin(value: CanvasLineJoin) {
    this.record('lineJoin', value)
  }

  set lineWidth(value: number) {
    this.record('lineWidth', value)
  }

  get globalAlpha(): number {
    return this.alpha
  }

  set globalAlpha(value: number) {
    this.alpha = value
    this.record('globalAlpha', value)
  }

  createLinearGradient(...args: number[]): CanvasGradient {
    const gradient = new RecordedGradient(args)
    this.record('createLinearGradient', gradient.operations)
    return gradient as unknown as CanvasGradient
  }

  beginPath(): void {
    this.record('beginPath')
  }

  moveTo(x: number, y: number): void {
    this.record('moveTo', x, y)
  }

  lineTo(x: number, y: number): void {
    this.record('lineTo', x, y)
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void {
    this.record('quadraticCurveTo', cpx, cpy, x, y)
  }

  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void {
    this.record('arc', x, y, radius, startAngle, endAngle)
  }

  stroke(): void {
    this.record('stroke')
  }

  fill(): void {
    this.record('fill')
  }

  save(): void {
    this.record('save')
  }

  restore(): void {
    this.record('restore')
  }

  private record(name: string, ...args: unknown[]): void {
    this.operations.push({ name, args })
  }
}

class RecordedGradient {
  readonly operations: RecordedOperation[]

  constructor(args: number[]) {
    this.operations = [{ name: 'gradient', args }]
  }

  addColorStop(offset: number, color: string): void {
    this.operations.push({ name: 'addColorStop', args: [offset, color] })
  }
}

const braidVoice: VoiceFeatures = {
  level: 0.62,
  peak: 0.71,
  onset: 0.18,
  onsetSerial: 3,
  speechActive: true,
  low: 0.28,
  mid: 0.47,
  high: 0.25
}

const braidPalette = getPaletteVariant('infrared', 'dark')
const braidTheme = THEME_TOKENS.dark
const braidSize = { w: 180, h: 32 }

const makeBraidHistory = (): TapeHistory => {
  const history = new TapeHistory(() => 0.25)
  for (let i = 0; i < 40; i++) {
    history.advance({ ...braidVoice, level: 0.18 + (i % 7) * 0.1 }, 0.03, i * 0.03)
  }
  return history
}

const drawBraidTransition = (progress: number): RecordedOperation[] => {
  const history = makeBraidHistory()
  const context = new RecordedCanvasContext()
  getTransition('braid')(
    context as unknown as CanvasRenderingContext2D,
    braidSize.w,
    braidSize.h,
    {
      time: 1.2,
      colorTime: 1.2,
      dt: 1 / 60,
      palette: braidPalette,
      theme: braidTheme,
      reducedMotion: false
    },
    {},
    {
      styleId: 'braid',
      history,
      runtime: {},
      time: 1.2,
      voice: braidVoice,
      ...braidSize,
      compactMix: 0,
      capturedAt: 0
    },
    progress
  )
  return context.operations
}

const drawLiveBraid = (): RecordedOperation[] => {
  const history = makeBraidHistory()
  const context = new RecordedCanvasContext()
  getStyle('braid').draw(
    context as unknown as CanvasRenderingContext2D,
    braidSize.w,
    braidSize.h,
    {
      history,
      voice: braidVoice,
      time: 1.2,
      dt: 0,
      tapeSpeed: 0,
      isPreview: false,
      random: Math.random,
      palette: braidPalette,
      theme: braidTheme,
      reducedMotion: false
    },
    {}
  )
  return context.operations
}

const drawBraidLoader = (): RecordedOperation[] => {
  const context = new RecordedCanvasContext()
  getLoader('braid')(
    context as unknown as CanvasRenderingContext2D,
    braidSize.w,
    braidSize.h,
    {
      time: 1.2,
      colorTime: 1.2,
      dt: 1 / 60,
      palette: braidPalette,
      theme: braidTheme,
      reducedMotion: false
    },
    {}
  )
  return context.operations
}

test('the public visualizer contract contains only the approved four styles', () => {
  assert.deepEqual(VISUALIZER_STYLE_IDS, ['classicTape', 'braid', 'stitches', 'pixel'])
  assert.deepEqual(OVERLAY_VISUALIZER_ROSTER, [
    { label: 'Classic', styleId: 'classicTape' },
    { label: 'Stitches', styleId: 'stitches' },
    { label: 'Pixel', styleId: 'pixel' },
    { label: 'Braid', styleId: 'braid' }
  ])
})

test('the expanded Braid transition preserves both renderer endpoints', () => {
  const source = drawLiveBraid()
  const transitionStart = drawBraidTransition(0)
  const loader = drawBraidLoader()
  const transitionEnd = drawBraidTransition(1)

  assert.deepEqual(transitionStart, source)
  assert.deepEqual(transitionEnd, loader)
  // Braid is a two-strand weave: one gradient stroke and one head dot per strand
  assert.equal(source.filter(({ name }) => name === 'createLinearGradient').length, 2)
  assert.equal(source.filter(({ name }) => name === 'quadraticCurveTo').length > 0, true)
  assert.equal(source.filter(({ name }) => name === 'arc').length, 2)
})

test('the Stitches transitions preserve their endpoints', () => {
  const loaderEnv = {
    time: 1.2,
    colorTime: 1.2,
    dt: 1 / 60,
    palette: braidPalette,
    theme: braidTheme,
    reducedMotion: false
  }
  const drawLiveStitches = (): RecordedOperation[] => {
    const context = new RecordedCanvasContext()
    getStyle('stitches').draw(
      context as unknown as CanvasRenderingContext2D,
      braidSize.w,
      braidSize.h,
      {
        history: makeBraidHistory(),
        voice: braidVoice,
        time: 1.2,
        dt: 0,
        tapeSpeed: 0,
        isPreview: false,
        random: Math.random,
        palette: braidPalette,
        theme: braidTheme,
        reducedMotion: false
      },
      {}
    )
    return context.operations
  }
  const drawStitchesTransition = (progress: number): RecordedOperation[] => {
    const context = new RecordedCanvasContext()
    getTransition('stitches')(
      context as unknown as CanvasRenderingContext2D,
      braidSize.w,
      braidSize.h,
      loaderEnv,
      {},
      {
        styleId: 'stitches',
        history: makeBraidHistory(),
        runtime: {},
        time: 1.2,
        voice: braidVoice,
        ...braidSize,
        compactMix: 0,
        capturedAt: 0
      },
      progress
    )
    return context.operations
  }
  const drawStitchesLoader = (): RecordedOperation[] => {
    const context = new RecordedCanvasContext()
    getLoader('stitches')(
      context as unknown as CanvasRenderingContext2D,
      braidSize.w,
      braidSize.h,
      loaderEnv,
      {}
    )
    return context.operations
  }

  // The fresh runtime state anchors the ribbon crest at env.time in both the
  // transition's final frame and the standalone loader, so they must match.
  assert.deepEqual(drawStitchesTransition(0), drawLiveStitches())
  assert.deepEqual(drawStitchesTransition(1), drawStitchesLoader())

  // Collapsed: progress 0 is the live meter's exact frame.
  const levels = [0.15, 0.62, 0.9, 0.41, 0.74, 0.28, 0.05]
  const liveContext = new RecordedCanvasContext()
  drawCompactVisualizer(
    liveContext as unknown as CanvasRenderingContext2D,
    182,
    48,
    {
      history: new TapeHistory(() => 0.25),
      voice: braidVoice,
      time: 1.2,
      dt: 0,
      tapeSpeed: 0,
      isPreview: false,
      random: Math.random,
      palette: braidPalette,
      theme: braidTheme,
      reducedMotion: false
    },
    { compactLevels: [...levels] },
    'stitches'
  )
  const loaderContext = new RecordedCanvasContext()
  getCompactLoader('stitches')(
    loaderContext as unknown as CanvasRenderingContext2D,
    182,
    48,
    loaderEnv,
    {},
    { frozenLevels: [...levels], stopPhase: 0.2, runtime: {} },
    0
  )
  assert.equal(liveContext.operations.length > 0, true)
  assert.deepEqual(loaderContext.operations, liveContext.operations)
})

test('the collapsed Braid handoff opens on the meter frame and settles independently', () => {
  const size = { w: 182, h: 48 }
  const time = 1.2
  const levels = [0.15, 0.62, 0.9, 0.41, 0.74, 0.28, 0.05]
  const loaderEnv = {
    time,
    colorTime: time,
    dt: 1 / 60,
    palette: braidPalette,
    theme: braidTheme,
    reducedMotion: false
  }
  const drawCompactLoader = (frozenLevels: number[], progress: number): RecordedOperation[] => {
    const context = new RecordedCanvasContext()
    getCompactLoader('braid')(
      context as unknown as CanvasRenderingContext2D,
      size.w,
      size.h,
      loaderEnv,
      {},
      { frozenLevels, stopPhase: 0.2, runtime: {} },
      progress
    )
    return context.operations
  }

  // dt 0 keeps the seeded nonuniform levels untouched, so this is the live
  // meter's final frame for exactly the levels the loader will be handed.
  const liveContext = new RecordedCanvasContext()
  drawCompactVisualizer(
    liveContext as unknown as CanvasRenderingContext2D,
    size.w,
    size.h,
    {
      history: new TapeHistory(() => 0.25),
      voice: braidVoice,
      time,
      dt: 0,
      tapeSpeed: 0,
      isPreview: false,
      random: Math.random,
      palette: braidPalette,
      theme: braidTheme,
      reducedMotion: false
    },
    { compactLevels: [...levels] },
    'braid'
  )
  assert.equal(liveContext.operations.length > 0, true)
  assert.deepEqual(drawCompactLoader([...levels], 0), liveContext.operations)

  // Settled, the loader is autonomous: the frozen meter no longer shapes it.
  const settled = drawCompactLoader([...levels], 1)
  assert.equal(settled.length > 0, true)
  assert.deepEqual(
    drawCompactLoader(
      Array.from({ length: 7 }, () => 0),
      1
    ),
    settled
  )
})

test('a hover resume in the demo silent tail opens on a burst, even mid-coast', () => {
  // Park the demo deep in the 2.4s..3.6s
  // silent tail (where a coasting preview stops), run the exact resume loop,
  // and require audible, rising speech within a few frames of resuming.
  const demo = new DemoVoice()
  for (let t = 0; t < 3.0; t += TAPE_STEP) demo.advance(TAPE_STEP)
  assert.equal(demo.advance(0).speechActive, false)
  const gap = demo.secondsUntilNextBurst(1)
  assert.ok(gap > 0, 'the silent tail must report a skippable gap')
  for (let skipped = 0; skipped < gap; skipped += TAPE_STEP) demo.advance(TAPE_STEP)
  assert.equal(demo.secondsUntilNextBurst(1), 0, 'the skip must land inside the strong opening')
  let voice = demo.advance(0)
  for (let i = 0; i < 5; i++) voice = demo.advance(TAPE_STEP)
  assert.equal(voice.speechActive, true)
  assert.ok(voice.level > 0.1, 'the resumed loop must open loud, not murmuring')
  // The expanded tape keeps its milder rule: mid-speech is never skipped.
  const tapeDemo = new DemoVoice()
  for (let t = 0; t < 1.35; t += TAPE_STEP) tapeDemo.advance(TAPE_STEP)
  assert.equal(tapeDemo.secondsUntilNextBurst(2.4), 0)
})
