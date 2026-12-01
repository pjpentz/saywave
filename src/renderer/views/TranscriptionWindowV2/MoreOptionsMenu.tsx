import { Settings as SettingsGear } from 'lucide-react'
import type { ComponentType, FC, ReactNode } from 'react'

import type { OverlayLayout } from '@common/overlayGeometry'
import { RECORDING_ACTION_COPY } from '@common/recordingActionCopy'

import {
  IconCheck,
  IconCollapseDisplay,
  IconExpandDisplay,
  IconHistoryClock,
  IconPalette,
  IconPencilSparkles,
  IconSquareOutline,
  IconX,
  type OverlayIconProps
} from '../../components/ui/icons'

interface MoreOptionsMenuProps {
  layout: OverlayLayout
  refinementSummary: string
  transformsAvailable: boolean
  insertShortcut: string
  reviewShortcut: string
  cancelShortcut: string
  onInsert: () => void
  onReview: () => void
  onRefinement: () => void
  onTransformsPage: () => void
  onAppearance: () => void
  onHistory: () => void
  onSettings: () => void
  onToggleLayout: () => void
  onCancel: () => void
}

/**
 * Lucide accepts a wider `size` than the overlay icon contract, so it is adapted
 * here rather than loosening the contract every hand-authored glyph relies on.
 */
const IconSettings: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <SettingsGear size={size} className={className} aria-hidden />
)

const MenuRow: FC<{
  icon: ComponentType<OverlayIconProps>
  label: string
  shortcut?: string
  trailing?: ReactNode
  onClick: () => void
}> = ({ icon: Icon, label, shortcut, trailing, onClick }) => (
  <button
    type="button"
    className="flex h-8 w-full items-center gap-2 rounded-lg p-2 text-left text-[12px] font-normal leading-4 text-text-icon-5 transition-colors duration-[120ms] hover:bg-secondary-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
    onClick={onClick}
  >
    {/* Size is pinned so imported icon sets match the hand-authored 16px glyphs. */}
    <Icon size={16} className="flex-none text-text-icon-3" />
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {trailing}
    {shortcut && (
      <span className="flex-none text-right text-[11px] leading-4 text-text-icon-3">
        {shortcut}
      </span>
    )}
  </button>
)

const Separator: FC = () => (
  <div className="flex h-2 items-center px-2" aria-hidden="true">
    <div className="h-px w-full bg-border-2" />
  </div>
)

const MoreOptionsMenu: FC<MoreOptionsMenuProps> = ({
  layout,
  refinementSummary,
  transformsAvailable,
  insertShortcut,
  reviewShortcut,
  cancelShortcut,
  onInsert,
  onReview,
  onRefinement,
  onTransformsPage,
  onAppearance,
  onHistory,
  onSettings,
  onToggleLayout,
  onCancel
}) => {
  const collapsed = layout === 'collapsed'
  return (
    <div className="h-full w-full p-2">
      {/* The expanded pill exposes these as buttons, so the menu only carries them when collapsed. */}
      {collapsed && (
        <>
          <MenuRow
            icon={IconCheck}
            label={RECORDING_ACTION_COPY['stop-insert'].label}
            shortcut={insertShortcut}
            onClick={onInsert}
          />
          <MenuRow
            icon={IconSquareOutline}
            label={RECORDING_ACTION_COPY['stop-review'].label}
            shortcut={reviewShortcut}
            onClick={onReview}
          />
          <MenuRow
            icon={IconX}
            label={RECORDING_ACTION_COPY.cancel.label}
            shortcut={cancelShortcut}
            onClick={onCancel}
          />
          <Separator />
        </>
      )}
      {/*
       * Unconfigured transforms route to the Transforms page instead of a dead end.
       * When transforms are available and the layout is expanded, the pill's own
       * transform chip is the entry point, so this row is redundant and hidden;
       * collapsed layout has no chip, so the row always carries this action there.
       */}
      {(collapsed || !transformsAvailable) && (
        <MenuRow
          icon={IconPencilSparkles}
          label="Transform"
          trailing={
            <span className="w-24 flex-none truncate text-right text-[10px] font-medium leading-4 text-text-icon-3">
              {transformsAvailable
                ? refinementSummary.replace(/^No refinement\b/, 'No transform')
                : 'Set up'}
            </span>
          }
          onClick={transformsAvailable ? onRefinement : onTransformsPage}
        />
      )}
      {collapsed ? (
        <>
          <MenuRow icon={IconPalette} label="Appearance" onClick={onAppearance} />
          <MenuRow icon={IconExpandDisplay} label="Expand display" onClick={onToggleLayout} />
          <Separator />
          <MenuRow icon={IconHistoryClock} label="History" onClick={onHistory} />
          <MenuRow icon={IconSettings} label="Settings" onClick={onSettings} />
        </>
      ) : (
        <>
          <MenuRow icon={IconHistoryClock} label="History" onClick={onHistory} />
          <MenuRow icon={IconSettings} label="Settings" onClick={onSettings} />
          <Separator />
          <MenuRow icon={IconPalette} label="Appearance" onClick={onAppearance} />
          <MenuRow icon={IconCollapseDisplay} label="Collapse display" onClick={onToggleLayout} />
        </>
      )}
    </div>
  )
}

export default MoreOptionsMenu
