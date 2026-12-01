/**
 * AppShell.tsx
 * Top-level routing component that handles the main application structure.
 * Provides a vertical sidebar navigation and main content area layout.
 */

import { FC, useEffect } from 'react'
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom'
import HistoryPage from './History/HistoryPage'
import SettingsPage from './Settings'
import PromptsPage from './Prompts/PromptsPage'
import { HistoryProvider } from '../contexts/HistoryContext'
import { PromptEditorStateProvider } from '../contexts/PromptEditorStateProvider'
import { usePromptEditorState } from '../hooks/usePromptEditorState'
import MainSidebarNav from '../components/ui/MainSidebarNav'

const AppShellContent: FC = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { promptEditorState, setPromptEditorState } = usePromptEditorState()
  let currentView: 'history' | 'prompts' | 'settings' = 'history'
  if (location.pathname.startsWith('/settings')) currentView = 'settings'
  else if (location.pathname.startsWith('/prompts')) currentView = 'prompts'

  const handleViewChange = (view: 'history' | 'prompts' | 'settings'): void => {
    if (view !== currentView && currentView === 'prompts' && promptEditorState.isSaving) {
      return
    }

    if (
      view !== currentView &&
      currentView === 'prompts' &&
      promptEditorState.isEditing &&
      promptEditorState.isDirty &&
      !window.confirm('Discard your unsaved changes to this transform?')
    ) {
      return
    }

    if (view !== currentView && currentView === 'prompts') {
      setPromptEditorState({ isEditing: false, isDirty: false, isSaving: false })
    }

    if (view === 'history') navigate('/')
    else if (view === 'prompts') navigate('/prompts')
    else navigate('/settings')
  }

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (
        currentView === 'prompts' &&
        (promptEditorState.isSaving || (promptEditorState.isEditing && promptEditorState.isDirty))
      ) {
        event.preventDefault()
        event.returnValue = ''
      }
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [currentView, promptEditorState])

  return (
    <HistoryProvider>
      <div className="relative h-screen w-screen bg-container-3 overflow-hidden">
        {/* Transparent draggable bar at the very top */}
        <div className="absolute top-0 left-0 w-full h-2 bg-transparent draggable z-10" />
        <div className="flex h-full w-full">
          {/* Primary Navigation */}
          <div className="flex w-22 justify-center">
            <MainSidebarNav activeView={currentView} onViewChange={handleViewChange} />
          </div>

          {/* Main Content Area */}
          <div className="flex-1 flex justify-center items-start ml-2">
            <Routes>
              <Route path="/" element={<HistoryPage />} />
              <Route path="/prompts/*" element={<PromptsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </div>
        </div>
      </div>
    </HistoryProvider>
  )
}

// Top-level shell for routing between main views
const AppShell: FC = () => (
  <PromptEditorStateProvider>
    <AppShellContent />
  </PromptEditorStateProvider>
)

export default AppShell
