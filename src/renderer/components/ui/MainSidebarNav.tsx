import { History, Settings, PencilSparkles } from 'lucide-react'

import { TRANSFORMS_LABEL } from '@common/product'

import Tooltip from './Tooltip'

interface MainSidebarNavProps {
  activeView: 'history' | 'prompts' | 'settings'
  onViewChange: (view: 'history' | 'prompts' | 'settings') => void
}

// Vertical sidebar navigation with icon buttons
const MainSidebarNav = ({ activeView, onViewChange }: MainSidebarNavProps): JSX.Element => {
  return (
    <nav className="flex translate-x-1 flex-col items-center h-full draggable mt-16 gap-3">
      <Tooltip label="History" side="right">
        <button
          type="button"
          aria-label="History"
          aria-current={activeView === 'history' ? 'page' : undefined}
          onClick={() => onViewChange('history')}
          className={`no-drag p-2 w-13 h-10 rounded-lg transition-colors flex items-center justify-center
            ${
              activeView === 'history'
                ? 'bg-secondary-2 text-text-icon-5'
                : 'text-text-icon-3 hover:bg-secondary-2'
            }
          `}
        >
          <History size={20} aria-hidden="true" />
        </button>
      </Tooltip>
      <Tooltip label={TRANSFORMS_LABEL} side="right">
        <button
          type="button"
          aria-label={TRANSFORMS_LABEL}
          aria-current={activeView === 'prompts' ? 'page' : undefined}
          onClick={() => onViewChange('prompts')}
          className={`no-drag p-2 w-13 h-10 rounded-lg transition-colors flex items-center justify-center
            ${
              activeView === 'prompts'
                ? 'bg-secondary-2 text-text-icon-5'
                : 'text-text-icon-3 hover:bg-secondary-2'
            }
          `}
        >
          <PencilSparkles size={20} aria-hidden="true" />
        </button>
      </Tooltip>
      <Tooltip label="Settings" side="right">
        <button
          type="button"
          aria-label="Settings"
          aria-current={activeView === 'settings' ? 'page' : undefined}
          onClick={() => onViewChange('settings')}
          className={`no-drag p-2 w-13 h-10 rounded-lg transition-colors flex items-center justify-center
            ${
              activeView === 'settings'
                ? 'bg-secondary-2 text-text-icon-5'
                : 'text-text-icon-3 hover:bg-secondary-2'
            }
          `}
        >
          <Settings size={20} aria-hidden="true" />
        </button>
      </Tooltip>
    </nav>
  )
}

export default MainSidebarNav
