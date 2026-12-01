import { createContext } from 'react'

export interface PromptEditorState {
  isEditing: boolean
  isDirty: boolean
  isSaving: boolean
}

export interface PromptEditorStateContextValue {
  promptEditorState: PromptEditorState
  setPromptEditorState: (state: PromptEditorState) => void
}

export const PromptEditorStateContext = createContext<PromptEditorStateContextValue | undefined>(
  undefined
)
