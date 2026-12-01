import { ArrowLeft, Check } from 'lucide-react'
import type { FC } from 'react'

import { DEFAULT_OPENAI_REFINEMENT_MODEL, OPENAI_REFINEMENT_MODELS } from '@common/constants'
import type { Prompt } from '@common/types/prompts'

interface RefinementMenuContentProps {
  prompts: Prompt[]
  selectedPromptId: string | null
  /** False when opened from the pill's transform chip, which has no "more options" to return to. */
  showBack: boolean
  onBack: () => void
  onPromptChange: (promptId: string | null) => void
}

const refinementModelLabel = (modelId: string | undefined): string => {
  const effectiveId = modelId ?? DEFAULT_OPENAI_REFINEMENT_MODEL
  return OPENAI_REFINEMENT_MODELS.find((model) => model.id === effectiveId)?.label ?? effectiveId
}

const SelectionRow: FC<{
  label: string
  selected: boolean
  /** Hover-revealed detail on the row's right edge; the model is read-only here. */
  modelLabel?: string
  onClick: () => void
}> = ({ label, selected, modelLabel, onClick }) => (
  <button
    type="button"
    aria-pressed={selected}
    className={`group flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] leading-4 text-text-icon-5 transition-colors duration-[120ms] hover:bg-secondary-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5 ${
      selected ? 'font-medium' : 'font-normal'
    }`}
    onClick={onClick}
  >
    <span className="flex h-4 w-4 flex-none items-center justify-center">
      {selected && <Check size={16} strokeWidth={1.75} />}
    </span>
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {modelLabel && (
      <span className="flex-none text-[11px] font-normal leading-4 text-text-icon-3 opacity-0 transition-opacity duration-[120ms] group-hover:opacity-100 group-focus-visible:opacity-100">
        {modelLabel}
      </span>
    )}
  </button>
)

const RefinementMenuContent: FC<RefinementMenuContentProps> = ({
  prompts,
  selectedPromptId,
  showBack,
  onBack,
  onPromptChange
}) => {
  return (
    <div className="flex h-full w-full flex-col gap-1 p-4">
      {/* Without a back arrow the title sits flush left; a spacer would read as a layout gap. */}
      <div className="flex h-6 items-center gap-1">
        {showBack && (
          <button
            type="button"
            aria-label="Back to more options"
            className="flex h-6 w-6 flex-none items-center justify-center rounded-md text-text-icon-3 transition-colors duration-[120ms] hover:bg-secondary-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
            onClick={onBack}
          >
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          </button>
        )}
        <h2 className="text-[14px] font-normal leading-5 text-text-icon-5">Transform</h2>
      </div>
      <div
        className="overlay-scrollbar min-h-0 flex-1 overflow-y-auto"
        aria-label="Transform choices"
      >
        <SelectionRow
          label="No transform"
          selected={selectedPromptId === null}
          onClick={() => onPromptChange(null)}
        />
        {prompts.map((prompt) => (
          <SelectionRow
            key={prompt.id}
            label={prompt.name}
            selected={selectedPromptId === prompt.id}
            modelLabel={refinementModelLabel(prompt.model)}
            onClick={() => onPromptChange(prompt.id)}
          />
        ))}
      </div>
    </div>
  )
}

export default RefinementMenuContent
