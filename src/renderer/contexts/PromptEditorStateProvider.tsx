import { ReactNode, useCallback, useState } from 'react'
import { PromptEditorStateContext } from './PromptEditorStateContext'
import type { PromptEditorState } from './PromptEditorStateContext'

export const PromptEditorStateProvider = ({ children }: { children: ReactNode }): JSX.Element => {
  const [promptEditorState, setPromptEditorState] = useState<PromptEditorState>({
    isEditing: false,
    isDirty: false,
    isSaving: false
  })

  const updatePromptEditorState = useCallback((state: PromptEditorState): void => {
    setPromptEditorState(state)
  }, [])

  return (
    <PromptEditorStateContext.Provider
      value={{ promptEditorState, setPromptEditorState: updatePromptEditorState }}
    >
      {children}
    </PromptEditorStateContext.Provider>
  )
}
