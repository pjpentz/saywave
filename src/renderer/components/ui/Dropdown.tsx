import { FC } from 'react'
import { ChevronDown } from 'lucide-react'

interface DropdownOption {
  value: string
  label: string
}

interface DropdownProps {
  value: string
  onChange: (value: string) => void
  options: DropdownOption[]
  disabled?: boolean
  className?: string
}

/**
 * Dropdown - styled native select with custom chevron icon
 */
const Dropdown: FC<DropdownProps> = ({
  value,
  onChange,
  options,
  disabled = false,
  className = ''
}) => {
  return (
    <div className={`relative w-full ${className}`}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`w-full appearance-none pr-10 pl-3 h-8 rounded-lg border-[1.5px] text-bodyR font-regular transition-colors overflow-hidden whitespace-nowrap text-ellipsis
          bg-container-1 text-text-icon-5 border-border-3
          hover:border-border-4 focus:border-border-5 focus:outline-none
          ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} className="text-text-icon-5 bg-container-1">
            {opt.label}
          </option>
        ))}
      </select>
      {/* Custom Chevron Icon */}
      <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 flex items-center">
        <ChevronDown className="w-3 h-3 text-text-icon-3" />
      </span>
      {/* Hide default arrow in Webkit browsers */}
      <style>{`
        select::-ms-expand { display: none; }
        select::-webkit-inner-spin-button, select::-webkit-outer-spin-button { appearance: none; margin: 0; }
        select::-webkit-input-placeholder { color: inherit; }
        select { background-image: none !important; }
      `}</style>
    </div>
  )
}

export default Dropdown
