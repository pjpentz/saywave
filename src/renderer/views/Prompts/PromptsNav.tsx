import { FC } from 'react'
import { Plus, RotateCcw } from 'lucide-react'

import { TRANSFORMS_LABEL } from '@common/product'
import IconButton from '@renderer/components/ui/IconButton'

import { usePrompts } from '../../hooks/usePrompts'

interface PromptsNavProps {
  selectedId?: string
  onSelect: (id: string | undefined) => void
  onCreateNew: () => void
  onReset: () => Promise<void>
  disabled?: boolean
}

/**
 * PromptsNav.tsx
 * Dedicated navigation panel for the Prompts page
 */
const PromptsNav: FC<PromptsNavProps> = ({
  selectedId,
  onSelect,
  onCreateNew,
  onReset,
  disabled = false
}) => {
  const { prompts, loading } = usePrompts()
  return (
    <div className="w-64 flex-shrink-0 flex flex-col border-r border-border-1">
      {/* Nav Header */}
      <div className="pl-4 pr-2 h-10 flex items-center border-b border-border-1 draggable sticky top-0 z-10">
        <div className="flex-1 flex items-center justify-between">
          <h1 className="text-h1 font-medium text-text-icon-3">{TRANSFORMS_LABEL}</h1>
          <div className="flex items-center gap-1 no-drag">
            <IconButton
              aria-label="Reset to defaults"
              onClick={() => void onReset()}
              disabled={disabled}
              className="disabled:opacity-50 disabled:cursor-not-allowed"
              tooltip="Reset to defaults"
              tooltipPosition="left"
            >
              <RotateCcw className="w-4 h-4" />
            </IconButton>
            <IconButton
              aria-label="Create new transform"
              onClick={onCreateNew}
              disabled={disabled}
              className="disabled:opacity-50 disabled:cursor-not-allowed"
              tooltip="New transform"
              tooltipPosition="left"
            >
              <Plus className="w-4 h-4" />
            </IconButton>
          </div>
        </div>
      </div>
      {/* Nav List */}
      <nav className="flex-1 overflow-y-auto p-2">
        {loading ? (
          <div className="px-4 py-2 text-bodyR text-text-icon-3">Loading...</div>
        ) : (
          <>
            {/* Prompt Items */}
            {prompts.map((prompt) => {
              const isSelected = selectedId === prompt.id
              return (
                // Nav Item
                <button
                  key={prompt.id}
                  onClick={() => onSelect(prompt.id)}
                  disabled={disabled}
                  className={`w-full text-left transition-colors mb-1 last:mb-0 rounded-md px-3 py-2 flex flex-row items-center
                    ${isSelected ? 'bg-secondary-1' : 'hover:bg-secondary-1'} disabled:opacity-50 disabled:cursor-not-allowed
                  `}
                >
                  {/* Prompt Name */}
                  <span
                    className={`flex-1 truncate text-bodyR ${isSelected ? 'font-medium text-text-icon-5' : 'font-regular text-text-icon-3'}`}
                  >
                    {prompt.name}
                  </span>
                </button>
              )
            })}
          </>
        )}
      </nav>
    </div>
  )
}

export default PromptsNav
