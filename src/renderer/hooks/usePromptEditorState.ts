import { useContext } from 'react'
import { PromptEditorStateContext } from '../contexts/PromptEditorStateContext'
import type { PromptEditorStateContextValue } from '../contexts/PromptEditorStateContext'

export function usePromptEditorState(): PromptEditorStateContextValue {
  const context = useContext(PromptEditorStateContext)
  if (!context)
    throw new Error('usePromptEditorState must be used within PromptEditorStateProvider')
  return context
}
