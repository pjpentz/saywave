import { FC, useCallback, useEffect, useRef, useState } from 'react'

import { TRANSFORMS_LABEL } from '@common/product'

import PromptForm from './PromptForm'
import type { PromptFormHandle } from './PromptForm'
import PromptsNav from './PromptsNav'
import { usePrompts } from '../../hooks/usePrompts'
import { PromptsProvider } from '../../contexts/PromptsContext'
import { usePromptEditorState } from '../../hooks/usePromptEditorState'
import ProviderSettingsModal from '../../components/ui/ProviderSettingsModal'

// Simple EmptyState component for clarity and reuse
const EmptyState: FC<{ onGoToSettings: () => void }> = ({ onGoToSettings }) => (
  <div className="flex flex-col items-center justify-center flex w-full max-w-[calc(100vw-16px)] h-[calc(100vh-16px)] mr-2 p-12 bg-container-2 border border-border-2 rounded-lg">
    <div className="text-xl font-medium text-text-icon-5 mb-2">{TRANSFORMS_LABEL}</div>
    <div className="text-bodyR text-text-icon-3 mb-6 max-w-md text-center">
      Use AI to instantly improve, rewrite, or format your text
    </div>
    <button
      className="bg-primary-1 text-text-icon-1 rounded-md px-5 py-2 text-bodyR font-medium hover:bg-primary-2 transition-colors"
      onClick={onGoToSettings}
    >
      Connect an AI provider
    </button>
  </div>
)

const PromptsPageContent: FC = () => {
  const { prompts, resetPromptsToDefaults } = usePrompts()
  const { promptEditorState } = usePromptEditorState()
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined)
  const [previousSelectedId, setPreviousSelectedId] = useState<string | undefined>(undefined)
  const [providerConfigured, setProviderConfigured] = useState<boolean | null>(null)
  const [showProviderModal, setShowProviderModal] = useState(false)
  const promptFormRef = useRef<PromptFormHandle>(null)

  const shouldConfirmDiscard = useCallback((): boolean => {
    if (promptEditorState.isSaving) return false
    if (!promptEditorState.isEditing || !promptEditorState.isDirty) return true
    return window.confirm('Discard your unsaved changes to this transform?')
  }, [promptEditorState])

  const selectWithoutConfirmation = useCallback((id: string | undefined): void => {
    setSelectedId(id)
  }, [])

  const handleSelect = useCallback(
    (id: string | undefined): void => {
      if (id === selectedId || !shouldConfirmDiscard()) return
      setSelectedId(id)
    },
    [selectedId, shouldConfirmDiscard]
  )

  const handleCreateNew = useCallback((): void => {
    if (selectedId === 'new' || !shouldConfirmDiscard()) return
    setPreviousSelectedId(selectedId)
    setSelectedId('new')
  }, [selectedId, shouldConfirmDiscard])

  const handleReset = useCallback(async (): Promise<void> => {
    if (promptEditorState.isSaving) return

    if (
      !window.confirm("Reset to defaults? This will remove any custom transforms you've created.")
    ) {
      return
    }

    // Discard the local draft before resetting persisted prompts. If the reset fails,
    // the user has still explicitly confirmed that the draft may be discarded.
    promptFormRef.current?.discardDraft()

    try {
      await resetPromptsToDefaults()
      await window.api.setUserPromptSelection(null)
      setPreviousSelectedId(undefined)
      setSelectedId(undefined)
    } catch {
      console.error('Failed to reset prompts')
    }
  }, [promptEditorState.isSaving, resetPromptsToDefaults])

  // Fetch provider status on mount and when modal closes
  useEffect(() => {
    if (!showProviderModal) {
      window.api
        .getSettingsOpenAiCredential()
        // Existing Keychain entries deliberately remain `unknown` until an explicit operation.
        // Do not hide Prompt workflows merely because this view did not read the secret.
        .then((snapshot) => setProviderConfigured(snapshot.status !== 'not-configured'))
    }
  }, [showProviderModal])

  // Keep the selection valid as persisted prompts are created, deleted, or reset.
  useEffect(() => {
    // A new prompt is only a local draft, so it is intentionally absent from `prompts`.
    if (selectedId === 'new') return

    if (prompts.length === 0) {
      if (selectedId !== undefined) setSelectedId(undefined)
      return
    }

    if (!selectedId || !prompts.some((prompt) => prompt.id === selectedId)) {
      setSelectedId(prompts[0].id)
    }
  }, [prompts, selectedId])

  // Show empty state if provider is not configured
  if (providerConfigured === false) {
    return (
      <div className="flex h-full w-full justify-center items-center">
        <>
          <EmptyState onGoToSettings={() => setShowProviderModal(true)} />
          <ProviderSettingsModal
            open={showProviderModal}
            onClose={() => setShowProviderModal(false)}
          />
        </>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full justify-center items-start">
      <div className="bg-container-1 rounded-lg border border-border-2 flex w-full max-w-[calc(100vw-16px)] h-[calc(100vh-16px)] overflow-y-auto mt-2 mr-2 mb-2 ml-0">
        {/* Side Navigation */}
        <PromptsNav
          selectedId={selectedId}
          onSelect={handleSelect}
          onCreateNew={handleCreateNew}
          onReset={handleReset}
          disabled={promptEditorState.isSaving}
        />
        <div className="flex-1 h-full min-h-0 flex flex-col">
          {/* Content Body */}
          <div className="flex-1 overflow-y-auto">
            <PromptForm
              ref={promptFormRef}
              selectedId={selectedId}
              previousSelectedId={previousSelectedId}
              onSelectWithoutConfirmation={selectWithoutConfirmation}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

const PromptsPage: FC = () => {
  return (
    <PromptsProvider>
      <PromptsPageContent />
    </PromptsProvider>
  )
}

export default PromptsPage
