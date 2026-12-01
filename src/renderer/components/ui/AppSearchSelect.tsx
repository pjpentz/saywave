// AppSearchSelect.tsx
import { FC, useState, useRef, useEffect } from 'react'
import { Plus } from 'lucide-react'
import Chip from './Chip'
import SecondaryButton from './SecondaryButton'

interface AppOption {
  value: string // bundleId
  label: string // appName
}

interface AppSearchSelectProps {
  selected: string[]
  onChange: (selected: string[]) => void
  disabled?: boolean
  /**
   * Function to fetch all available apps. Called lazily when user opens dropdown.
   */
  onFetchApps: () => Promise<AppOption[]>
  /**
   * Function to get the display name for a selected app bundleId.
   * Used to show selected apps even before full app list is loaded.
   */
  getAppName: (bundleId: string) => string
}

/**
 * AppSearchSelect: Minimal searchable multi-select dropdown for apps with lazy loading
 * - selected: array of selected bundleIds
 * - onChange: callback with new selected array
 * - onFetchApps: async function to fetch all available apps
 * - getAppName: function to get display name for a bundleId
 */
const AppSearchSelect: FC<AppSearchSelectProps> = ({
  selected,
  onChange,
  disabled,
  onFetchApps,
  getAppName
}) => {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<AppOption[]>([])
  const [loadingApps, setLoadingApps] = useState(false)
  const [appsLoaded, setAppsLoaded] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [highlight, setHighlight] = useState<number>(-1)

  // Filter options by query and exclude already selected
  const filtered = options.filter(
    (opt) => opt.label.toLowerCase().includes(query.toLowerCase()) && !selected.includes(opt.value)
  )

  // Handle keyboard navigation
  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowDown') {
        setHighlight((h) => Math.min(h + 1, filtered.length - 1))
        e.preventDefault()
      } else if (e.key === 'ArrowUp') {
        setHighlight((h) => Math.max(h - 1, 0))
        e.preventDefault()
      } else if (e.key === 'Enter' && highlight >= 0 && filtered[highlight]) {
        handleSelect(filtered[highlight].value)
        e.preventDefault()
      } else if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, filtered, highlight])

  // Lazy load apps when dropdown opens
  const loadAppsIfNeeded = async (): Promise<void> => {
    if (appsLoaded || loadingApps) return

    setLoadingApps(true)
    try {
      const fetchedApps = await onFetchApps()
      setOptions(fetchedApps)
      setAppsLoaded(true)
    } catch {
      console.error('Failed to load apps')
    } finally {
      setLoadingApps(false)
    }
  }

  // Open dropdown on button click
  const handleButtonClick = (): void => {
    if (!open) {
      // Open dropdown first, then load apps
      setOpen(true)
      setQuery('')
      setHighlight(-1)
      setTimeout(() => inputRef.current?.focus(), 0)
      // Load apps after opening dropdown
      loadAppsIfNeeded()
    } else {
      setOpen(false)
    }
  }

  // Select an app
  const handleSelect = (value: string): void => {
    onChange([...selected, value])
    setQuery('')
    setOpen(false)
    setHighlight(-1)
    buttonRef.current?.focus()
  }

  // Remove a selected app
  const handleRemove = (value: string): void => {
    onChange(selected.filter((v) => v !== value))
  }

  // Click outside to close
  useEffect(() => {
    if (!open) return
    const handleClick = (e: MouseEvent): void => {
      if (
        !buttonRef.current?.contains(e.target as Node) &&
        !inputRef.current?.contains(e.target as Node) &&
        !listRef.current?.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    window.addEventListener('mousedown', handleClick)
    return () => window.removeEventListener('mousedown', handleClick)
  }, [open])

  return (
    <div className="relative w-full flex items-center">
      {/* Selected apps as tags */}
      <div className="flex flex-wrap">
        {selected.map((bundleId) => (
          <Chip
            key={bundleId}
            onClear={
              disabled
                ? undefined
                : () => {
                    handleRemove(bundleId)
                  }
            }
          >
            {getAppName(bundleId)}
          </Chip>
        ))}
      </div>
      {/* Add apps button */}
      <SecondaryButton
        ref={buttonRef}
        type="button"
        className="flex items-center gap-1 h-8 px-3"
        onClick={handleButtonClick}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Plus size={16} className="text-text-icon-5" />
        App
      </SecondaryButton>
      {/* Dropdown with search and options */}
      {open && (
        <div className="absolute left-0 top-full mt-1 w-full z-10">
          <div className="rounded-lg bg-container-2 border border-border-3 shadow-lg p-2">
            <input
              ref={inputRef}
              type="text"
              className="w-full px-3 py-2 rounded-lg bg-container-1 border border-border-3 text-bodyR font-regular text-text-icon-5 placeholder:text-text-icon-3 mb-2 focus:outline-none"
              placeholder="Search apps..."
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlight(-1)
              }}
              autoFocus
              aria-label="Search apps"
              disabled={disabled || loadingApps}
            />
            <ul ref={listRef} className="max-h-48 overflow-auto rounded-lg" role="listbox">
              {loadingApps && (
                <li className="px-3 py-2 flex items-center gap-2">
                  <svg
                    className="animate-spin h-4 w-4 text-text-icon-3"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                    />
                  </svg>
                  <span className="text-bodyS text-text-icon-3">Loading apps...</span>
                </li>
              )}
              {!loadingApps && filtered.length === 0 && appsLoaded && (
                <li className="px-3 py-2 text-bodyS text-text-icon-3">No apps found</li>
              )}
              {!loadingApps &&
                filtered.map((opt, i) => (
                  <li
                    key={opt.value}
                    className={`px-3 py-2 cursor-pointer text-bodyR font-regular text-text-icon-5 hover:bg-secondary-2 ${
                      i === highlight ? 'bg-secondary-2' : ''
                    }`}
                    onMouseDown={() => handleSelect(opt.value)}
                    onMouseEnter={() => setHighlight(i)}
                    aria-selected={i === highlight}
                    role="option"
                  >
                    {opt.label}
                  </li>
                ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

export default AppSearchSelect
