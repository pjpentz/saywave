import type { VisualizerPaletteId, VisualizerStyleId } from './types/visualizer'

export const OVERLAY_VISUALIZER_ROSTER: ReadonlyArray<{
  label: string
  styleId: VisualizerStyleId
}> = [
  { label: 'Classic', styleId: 'classicTape' },
  { label: 'Stitches', styleId: 'stitches' },
  { label: 'Pixel', styleId: 'pixel' },
  { label: 'Braid', styleId: 'braid' }
]

export const OVERLAY_PALETTE_ROSTER: readonly VisualizerPaletteId[] = [
  'mono',
  'infrared',
  'bloom',
  'galaxy',
  'jade'
]
