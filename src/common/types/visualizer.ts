export const VISUALIZER_STYLE_IDS = ['classicTape', 'braid', 'stitches', 'pixel'] as const

export type VisualizerStyleId = (typeof VISUALIZER_STYLE_IDS)[number]

export const VISUALIZER_PALETTE_IDS = ['mono', 'infrared', 'bloom', 'galaxy', 'jade'] as const

export type VisualizerPaletteId = (typeof VISUALIZER_PALETTE_IDS)[number]

export const DEFAULT_VISUALIZER_STYLE_ID: VisualizerStyleId = 'classicTape'
export const DEFAULT_VISUALIZER_PALETTE_ID: VisualizerPaletteId = 'infrared'

export const isVisualizerStyleId = (value: unknown): value is VisualizerStyleId =>
  typeof value === 'string' && VISUALIZER_STYLE_IDS.includes(value as VisualizerStyleId)

export const isVisualizerPaletteId = (value: unknown): value is VisualizerPaletteId =>
  typeof value === 'string' && VISUALIZER_PALETTE_IDS.includes(value as VisualizerPaletteId)
