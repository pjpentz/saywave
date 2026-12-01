import { FC } from 'react'

import { useHistoryContext } from '../../hooks/useHistoryContext'

interface HistoryNavProps {
  selectedItemId?: string
  onSelect: (id: string) => void
}

/**
 * HistoryNav.tsx
 * Dedicated navigation panel for the History page
 */
const HistoryNav: FC<HistoryNavProps> = ({ selectedItemId, onSelect }) => {
  const { historyItems, clearHistory } = useHistoryContext()
  return (
    <div className="w-64 flex-shrink-0 flex flex-col border-r border-border-1 bg-container-1">
      {/* Nav Header */}
      <div className="pl-4 pr-2 h-10 flex items-center border-b border-border-1 draggable sticky top-0 z-10">
        <div className="flex-1 flex items-center justify-between">
          <h1 className="text-h1 font-medium text-text-icon-3">History</h1>
          {historyItems.length > 0 && (
            <div className="flex items-center gap-1">
              <div className="no-drag">
                <button
                  type="button"
                  aria-label="Delete all history"
                  className="inline-flex h-6 -translate-y-px items-center justify-center rounded px-2 text-bodyS font-regular text-text-icon-3 transition-colors hover:bg-secondary-1 active:bg-secondary-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-5"
                  onClick={async () => {
                    if (
                      window.confirm(
                        'Are you sure you want to delete all history? This action cannot be undone.'
                      )
                    ) {
                      await clearHistory()
                    }
                  }}
                >
                  Delete all
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {/* Nav List */}
      <nav className="flex-1 overflow-y-auto p-2">
        {historyItems.length === 0 ? (
          <p className="px-3 pt-3 text-sm text-text-icon-3">No entries yet</p>
        ) : (
          historyItems.map((item) => {
            const isSelected = selectedItemId === item.id
            return (
              // Nav Item
              <button
                key={item.id}
                onClick={() => onSelect(item.id)}
                className={`w-full text-left transition-colors mb-1 last:mb-0 rounded-md px-3 py-2 flex flex-col items-start
                  ${isSelected ? 'bg-secondary-1' : 'hover:bg-secondary-1'}
                `}
              >
                {/* Nav Item Top Line */}
                <div
                  className={`w-full truncate text-bodyR ${isSelected ? 'text-text-icon-5 font-medium' : 'text-text-icon-3 font-regular'}`}
                >
                  {item.text}
                </div>
                {/* Nav Item Bottom Line */}
                <div
                  className={`w-full truncate text-bodyS font-regular ${isSelected ? 'text-text-icon-4' : 'text-text-icon-2'} mt-0.5`}
                >
                  {new Date(item.timestamp).toLocaleString()}
                </div>
              </button>
            )
          })
        )}
      </nav>
    </div>
  )
}

export default HistoryNav
