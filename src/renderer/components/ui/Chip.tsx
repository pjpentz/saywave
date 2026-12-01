import { FC, ReactNode } from 'react'
import { X } from 'lucide-react'

interface ChipProps {
  children: ReactNode
  onClear?: () => void
  className?: string
  size?: 'default' | 'small'
}

/**
 * Chip - badge-like component with clear (X) button
 */
const Chip: FC<ChipProps> = ({ children, onClear, className = '', size = 'default' }) => {
  const sizeClasses =
    size === 'small'
      ? 'h-6 px-2 mr-1.5 text-bodyS bg-transparent border border-border-3 rounded-md'
      : 'h-8 pl-3 pr-2 mr-2 text-bodyR bg-container-1 border-[1.5px] border-border-3 rounded-md'

  return (
    <span
      className={`inline-flex items-center box-border font-regular text-text-icon-4 ${sizeClasses} ${className}`}
    >
      {children}
      {onClear && (
        <button
          type="button"
          className="p-0.5 text-red-400 hover:text-red-600 focus:outline-none"
          onClick={onClear}
          aria-label="Remove"
        >
          <X size={14} />
        </button>
      )}
    </span>
  )
}

export default Chip
