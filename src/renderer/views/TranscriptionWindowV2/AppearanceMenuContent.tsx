import { ArrowLeft } from 'lucide-react'
import { useState, type FC } from 'react'

import { OVERLAY_PALETTE_ROSTER, OVERLAY_VISUALIZER_ROSTER } from '@common/overlayAppearance'
import type { OverlayLayout } from '@common/overlayGeometry'
import type { VisualizerPaletteId, VisualizerStyleId } from '@common/types/visualizer'

import VisualizerCanvas from '../../components/functional/visualizer/VisualizerCanvas'
import { paletteSwatchColor } from '../../components/functional/visualizer/visualizerCore'
import type { EffectiveTheme, ThemeMode } from '../../hooks/useTheme'

interface AppearanceMenuContentProps {
  layout: OverlayLayout
  themePreference: ThemeMode
  effectiveTheme: EffectiveTheme
  styleId: VisualizerStyleId
  paletteId: VisualizerPaletteId
  onBack: () => void
  onThemeChange: (theme: ThemeMode) => void
  onStyleChange: (style: VisualizerStyleId) => void
  onPaletteChange: (palette: VisualizerPaletteId) => void
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' }
]

const AppearanceMenuContent: FC<AppearanceMenuContentProps> = ({
  layout,
  themePreference,
  effectiveTheme,
  styleId,
  paletteId,
  onBack,
  onThemeChange,
  onStyleChange,
  onPaletteChange
}) => {
  const [activePreviewStyle, setActivePreviewStyle] = useState<VisualizerStyleId | null>(null)

  return (
    <div className="flex h-full w-full flex-col gap-3 p-4">
      <div className="flex h-6 items-center gap-1">
        <button
          type="button"
          aria-label="Back to more options"
          className="flex h-6 w-6 flex-none items-center justify-center rounded-md text-text-icon-3 transition-colors duration-[120ms] hover:bg-secondary-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
          onClick={onBack}
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
        </button>
        <h2 className="text-[14px] font-normal leading-5 text-text-icon-5">Appearance</h2>
      </div>

      <div className="flex h-[52px] w-[320px] gap-1">
        <div className="h-[52px] w-[158px]">
          <span className="block h-4 text-[12px] font-medium leading-4 text-text-icon-3">
            Theme
          </span>
          <div className="mt-1 flex h-8 w-[156px] rounded-lg bg-secondary-1 p-1">
            {THEME_OPTIONS.map((option) => {
              const active = themePreference === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  className={`h-6 flex-1 rounded-md text-[11px] leading-4 transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5 ${
                    active
                      ? 'bg-primary-1 font-medium text-text-icon-1'
                      : 'font-normal text-text-icon-3'
                  }`}
                  onClick={() => onThemeChange(option.value)}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
        </div>
        <div className="h-[52px] w-[158px]">
          <span className="block h-4 text-[12px] font-medium leading-4 text-text-icon-3">
            Color
          </span>
          <div className="mt-1 flex h-8 items-center gap-2">
            {OVERLAY_PALETTE_ROSTER.map((palette) => (
              <button
                key={palette}
                type="button"
                aria-label={`${palette} visualizer color`}
                aria-pressed={paletteId === palette}
                className={`flex h-6 w-6 items-center justify-center rounded-full ring-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5 ${
                  paletteId === palette ? 'ring-[1.5px] ring-border-5' : 'ring-1 ring-transparent'
                }`}
                onClick={() => onPaletteChange(palette)}
              >
                <span
                  className="h-4 w-4 rounded-full"
                  style={{ backgroundColor: paletteSwatchColor(palette, effectiveTheme) }}
                />
              </button>
            ))}
          </div>
        </div>
      </div>

      <section className="min-h-0 flex-1" aria-label="Visualizer style">
        <h3 className="mb-2 text-[12px] font-medium leading-4 text-text-icon-3">Visualizer</h3>
        <div className="grid grid-cols-2 gap-2">
          {OVERLAY_VISUALIZER_ROSTER.map((style) => {
            const selected = styleId === style.styleId
            const active = selected || activePreviewStyle === style.styleId
            return (
              <button
                key={style.styleId}
                type="button"
                aria-pressed={selected}
                className={`flex h-[80px] min-w-0 flex-col gap-1 rounded-lg p-3 text-left ring-inset transition-colors duration-[120ms] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5 ${
                  selected
                    ? 'bg-container-1 ring-[1.25px] ring-border-5'
                    : `bg-secondary-1 ring-[1.25px] ${
                        activePreviewStyle === style.styleId ? 'ring-border-4' : 'ring-transparent'
                      }`
                }`}
                onMouseEnter={() => setActivePreviewStyle(style.styleId)}
                onMouseLeave={() => setActivePreviewStyle(null)}
                onFocus={() => setActivePreviewStyle(style.styleId)}
                onBlur={() => setActivePreviewStyle(null)}
                onClick={() => onStyleChange(style.styleId)}
              >
                <VisualizerCanvas
                  preview
                  animatePreview={activePreviewStyle === style.styleId}
                  styleId={style.styleId}
                  paletteId={active ? paletteId : 'mono'}
                  theme={effectiveTheme}
                  presentation={layout === 'collapsed' ? 'compact' : 'tape'}
                  className="block h-8 w-full"
                  aria-label={`${style.label} preview`}
                />
                <span
                  className={`w-full truncate text-[12px] leading-4 ${
                    active ? 'font-medium text-text-icon-5' : 'font-normal text-text-icon-3'
                  }`}
                >
                  {style.label}
                </span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}

export default AppearanceMenuContent
