import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { usePrompts } from '../../hooks/usePrompts'
import { usePromptEditorState } from '../../hooks/usePromptEditorState'
import TextArea from '../../components/ui/TextArea'
import { Trash2 } from 'lucide-react'
import IconButton from '../../components/ui/IconButton'
import AppSearchSelect from '../../components/ui/AppSearchSelect'
import Dropdown from '../../components/ui/Dropdown'
import PrimaryButton from '../../components/ui/PrimaryButton'
import SecondaryButton from '../../components/ui/SecondaryButton'
import Chip from '../../components/ui/Chip'
import {
  DEFAULT_OPENAI_REFINEMENT_MODEL,
  OPENAI_REFINEMENT_MODELS
} from '../../../common/constants'
import { readStoredAppName, resolveAppDisplayName } from '../../../common/types/prompts'
import type { Prompt } from '../../../common/types/prompts'

type PromptEditorMode = 'display' | 'edit'

interface PromptFormProps {
  selectedId?: string
  previousSelectedId?: string
  onSelectWithoutConfirmation: (id: string | undefined) => void
}

export interface PromptFormHandle {
  discardDraft: () => void
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Failed to save transform.'

const sortBundleIds = (bundleIds: string[] | undefined): string[] => [...(bundleIds || [])].sort()

// Missing model on a persisted prompt means the default; fall back to the default's own label if
// a stored id somehow no longer matches a known model.
const refinementModelLabel = (modelId: string | undefined): string => {
  const effectiveId = modelId || DEFAULT_OPENAI_REFINEMENT_MODEL
  return (
    OPENAI_REFINEMENT_MODELS.find((candidate) => candidate.id === effectiveId)?.label ??
    OPENAI_REFINEMENT_MODELS[0].label
  )
}

const refinementModelOptions = OPENAI_REFINEMENT_MODELS.map((candidate) => ({
  value: candidate.id,
  label: candidate.label
}))

const PromptForm = forwardRef<PromptFormHandle, PromptFormProps>(
  ({ selectedId, previousSelectedId, onSelectWithoutConfirmation }, ref) => {
    const { prompts, savePrompt, deletePrompt, appCache, getAppName } = usePrompts()
    const { setPromptEditorState } = usePromptEditorState()
    const isCreatingNew = selectedId === 'new'
    const currentPrompt = selectedId ? prompts.find((p) => p.id === selectedId) : undefined

    const [mode, setMode] = useState<PromptEditorMode>(isCreatingNew ? 'edit' : 'display')
    const [name, setName] = useState('')
    const [text, setText] = useState('')
    const [appBundleIds, setAppBundleIds] = useState<string[]>([])
    const [appNames, setAppNames] = useState<Record<string, string>>({})
    const [model, setModel] = useState<string>(DEFAULT_OPENAI_REFINEMENT_MODEL)
    const [isSaving, setIsSaving] = useState(false)
    const [saveError, setSaveError] = useState<string | null>(null)

    const nameInputRef = useRef<HTMLInputElement>(null)
    const textAreaRef = useRef<HTMLTextAreaElement>(null)
    const editButtonRef = useRef<HTMLButtonElement>(null)
    // Display names seen in the picker, so a newly bound app can be persisted with its real name.
    const pickerAppNamesRef = useRef<Map<string, string>>(new Map())

    const resetDraft = useCallback((prompt?: Prompt): void => {
      setName(prompt?.name || '')
      setText(prompt?.text || '')
      setAppBundleIds([...(prompt?.appBundleIds || [])])
      setAppNames({ ...(prompt?.appNames || {}) })
      setModel(prompt?.model || DEFAULT_OPENAI_REFINEMENT_MODEL)
    }, [])

    // Selecting an item always starts from its persisted values. New prompts are the one
    // exception: they intentionally begin as a blank edit draft.
    useEffect(() => {
      if (isCreatingNew) {
        resetDraft()
        setMode('edit')
      } else if (currentPrompt) {
        resetDraft(currentPrompt)
        setMode('display')
      } else {
        resetDraft()
        setMode('display')
      }

      setSaveError(null)
      setIsSaving(false)
    }, [currentPrompt, isCreatingNew, resetDraft, selectedId])

    // Focus the first useful control whenever an edit session begins.
    useEffect(() => {
      if (mode !== 'edit') return

      const focusTimer = window.setTimeout(() => {
        if (isCreatingNew) {
          nameInputRef.current?.focus()
        } else {
          textAreaRef.current?.focus()
        }
      }, 0)

      return () => window.clearTimeout(focusTimer)
    }, [isCreatingNew, mode])

    const fetchAllApps = useCallback(async (): Promise<{ value: string; label: string }[]> => {
      const apps = appCache.isLoaded ? appCache.apps : await window.api.getAllInstalledApps()
      const options = apps.map((app) => ({ value: app.bundleId, label: app.appName }))
      options.forEach((option) => pickerAppNamesRef.current.set(option.value, option.label))
      return options
    }, [appCache])

    // The picker hands back bundle IDs only; pair each one with the name it was listed under so
    // the binding never has to be resolved by enumeration again.
    const handleAppSelectionChange = useCallback(
      (nextBundleIds: string[]): void => {
        setAppBundleIds(nextBundleIds)
        setAppNames((previousNames) => {
          const nextNames: Record<string, string> = {}
          for (const bundleId of nextBundleIds) {
            // Only real names are stored; the bundle-ID fallback stays a render-time last resort.
            const knownName =
              readStoredAppName(previousNames, bundleId) ??
              pickerAppNamesRef.current.get(bundleId) ??
              appCache.appNameMap.get(bundleId)
            if (knownName) nextNames[bundleId] = knownName
          }
          return nextNames
        })
      },
      [appCache]
    )

    const applyAutomatically = appBundleIds.length > 0
    const hasNewPromptContent = Boolean(name.trim() || text.trim())

    const isDirty = useMemo(() => {
      if (mode !== 'edit') return false

      if (isCreatingNew) {
        return Boolean(
          name || text || appBundleIds.length > 0 || model !== DEFAULT_OPENAI_REFINEMENT_MODEL
        )
      }

      if (!currentPrompt) return false

      const effectiveName = name.trim() || currentPrompt.name
      const persistedAppBundleIds = currentPrompt.appBundleIds || []
      const persistedModel = currentPrompt.model || DEFAULT_OPENAI_REFINEMENT_MODEL

      return (
        effectiveName !== currentPrompt.name ||
        text !== currentPrompt.text ||
        applyAutomatically !== currentPrompt.applyAutomatically ||
        JSON.stringify(sortBundleIds(appBundleIds)) !==
          JSON.stringify(sortBundleIds(persistedAppBundleIds)) ||
        model !== persistedModel
      )
    }, [appBundleIds, applyAutomatically, currentPrompt, isCreatingNew, mode, model, name, text])

    const canSave = isCreatingNew ? hasNewPromptContent : Boolean(currentPrompt && isDirty)

    // AppShell and prompt navigation use this narrow signal to protect dirty drafts.
    useEffect(() => {
      setPromptEditorState({
        isEditing: mode === 'edit',
        isDirty,
        isSaving
      })
    }, [isDirty, isSaving, mode, setPromptEditorState])

    useEffect(() => {
      return () => {
        setPromptEditorState({ isEditing: false, isDirty: false, isSaving: false })
      }
    }, [setPromptEditorState])

    const discardDraft = useCallback((): void => {
      resetDraft(isCreatingNew ? undefined : currentPrompt)
      setSaveError(null)
      setMode(isCreatingNew ? 'edit' : 'display')
    }, [currentPrompt, isCreatingNew, resetDraft])

    useImperativeHandle(ref, () => ({ discardDraft }), [discardDraft])

    const handleCancel = (): void => {
      if (isSaving) return

      if (isCreatingNew) {
        discardDraft()
        const fallbackId =
          (previousSelectedId && prompts.some((prompt) => prompt.id === previousSelectedId)
            ? previousSelectedId
            : prompts[0]?.id) || undefined
        onSelectWithoutConfirmation(fallbackId)
        return
      }

      discardDraft()
      window.setTimeout(() => editButtonRef.current?.focus(), 0)
    }

    const handleSave = useCallback(async (): Promise<void> => {
      if (isSaving || !canSave) return

      const finalName = name.trim()
      const boundAppNames = { ...appNames }
      const promptToSave: Prompt | undefined = isCreatingNew
        ? finalName || text.trim()
          ? {
              id: `user_${Date.now()}`,
              name: finalName || 'Untitled',
              text,
              applyAutomatically,
              appBundleIds: [...appBundleIds],
              appNames: boundAppNames,
              model
            }
          : undefined
        : currentPrompt
          ? {
              ...currentPrompt,
              name: finalName || currentPrompt.name,
              text,
              applyAutomatically,
              appBundleIds: [...appBundleIds],
              appNames: boundAppNames,
              model
            }
          : undefined

      if (!promptToSave) return

      setIsSaving(true)
      setSaveError(null)

      try {
        await savePrompt(promptToSave)
        setMode('display')
        onSelectWithoutConfirmation(promptToSave.id)
        window.setTimeout(() => editButtonRef.current?.focus(), 0)
      } catch (error) {
        setSaveError(getErrorMessage(error))
      } finally {
        setIsSaving(false)
      }
    }, [
      appBundleIds,
      appNames,
      applyAutomatically,
      canSave,
      currentPrompt,
      isCreatingNew,
      isSaving,
      model,
      name,
      onSelectWithoutConfirmation,
      savePrompt,
      text
    ])

    // Support the platform's standard save shortcut without introducing another save path.
    useEffect(() => {
      if (mode !== 'edit') return

      const handleKeyDown = (event: KeyboardEvent): void => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          if (canSave && !isSaving) {
            void handleSave()
          }
        }
      }

      window.addEventListener('keydown', handleKeyDown)
      return () => window.removeEventListener('keydown', handleKeyDown)
    }, [canSave, handleSave, isSaving, mode])

    const handleNameBlur = (): void => {
      const trimmedName = name.trim()
      if (name !== trimmedName) setName(trimmedName)
    }

    const handleDelete = async (): Promise<void> => {
      if (
        !currentPrompt ||
        !window.confirm(`Are you sure you want to delete the transform "${currentPrompt.name}"?`)
      ) {
        return
      }

      try {
        await deletePrompt(currentPrompt.id)
        const remainingPrompts = prompts.filter((prompt) => prompt.id !== currentPrompt.id)
        onSelectWithoutConfirmation(remainingPrompts[0]?.id)
      } catch {
        // The context owns the error state; keep the current selection when deletion fails.
      }
    }

    if (!isCreatingNew && !currentPrompt) {
      return (
        <div className="p-6 text-text-icon-3">
          {selectedId
            ? 'Transform not found or loading...'
            : 'Select a transform to view its details.'}
        </div>
      )
    }

    const isEditing = mode === 'edit'
    const displayAppBundleIds = currentPrompt?.appBundleIds || []
    const displayAppName = (bundleId: string): string =>
      resolveAppDisplayName(bundleId, currentPrompt?.appNames, getAppName)
    const draftAppName = (bundleId: string): string =>
      resolveAppDisplayName(bundleId, appNames, getAppName)

    return (
      <div className="flex flex-col h-full">
        <div className="relative h-10 pl-2 pr-2 flex items-center border-b border-border-1 draggable sticky top-0 z-10 bg-container-1 rounded-t-lg">
          <div className="w-8 flex-shrink-0 no-drag">
            {!isCreatingNew && currentPrompt && !isEditing && (
              <IconButton
                aria-label="Delete transform"
                tooltip="Delete transform"
                tooltipPosition="right"
                onClick={() => void handleDelete()}
              >
                <Trash2 className="w-4 h-4" />
              </IconButton>
            )}
          </div>

          {isEditing ? (
            <input
              ref={nameInputRef}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={handleNameBlur}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              className="absolute left-1/2 top-1/2 h-7 -translate-x-1/2 -translate-y-1/2 min-w-[80px] max-w-[42%] [field-sizing:content] text-h1 font-medium text-text-icon-3 bg-transparent text-left whitespace-nowrap no-drag border-[1.5px] border-transparent focus:border-border-5 hover:border-border-4 rounded px-2 py-0 transition-colors duration-150 outline-none"
              placeholder="Untitled"
              spellCheck={false}
              aria-label="Transform name"
              disabled={isSaving}
            />
          ) : (
            <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 max-w-[42%] truncate text-h1 font-medium text-text-icon-3 pointer-events-none">
              {currentPrompt?.name || 'Untitled'}
            </span>
          )}

          <div className="ml-auto min-w-[150px] flex items-center justify-end gap-2 no-drag">
            {isEditing ? (
              <>
                <SecondaryButton size="small" onClick={handleCancel} disabled={isSaving}>
                  Cancel
                </SecondaryButton>
                <PrimaryButton
                  size="small"
                  onClick={() => void handleSave()}
                  disabled={!canSave || isSaving}
                >
                  {isSaving ? 'Saving…' : 'Save'}
                </PrimaryButton>
              </>
            ) : (
              <SecondaryButton
                ref={editButtonRef}
                size="small"
                onClick={() => {
                  setSaveError(null)
                  setMode('edit')
                }}
                disabled={!currentPrompt}
              >
                Edit
              </SecondaryButton>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-10 py-6 flex flex-col gap-5">
          {saveError && (
            <div className="text-bodyS text-status-error" aria-live="polite">
              {saveError}
            </div>
          )}

          {isEditing ? (
            <>
              <label className="block">
                <span className="text-h2 font-medium text-text-icon-3">Prompt</span>
                <TextArea
                  ref={textAreaRef}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  className="mt-1 min-h-[120px]"
                  disabled={isSaving}
                />
              </label>
              <div>
                <span className="text-h2 font-medium text-text-icon-3 block mb-2">Model</span>
                {/* w-fit parent so the select hugs its longest option instead of the column. */}
                <div className="w-fit">
                  <Dropdown
                    value={model}
                    onChange={setModel}
                    options={refinementModelOptions}
                    disabled={isSaving}
                  />
                </div>
              </div>
              <div>
                <span className="text-h2 font-medium text-text-icon-3 block mb-2">
                  Apply when using
                </span>
                <AppSearchSelect
                  selected={appBundleIds}
                  onChange={handleAppSelectionChange}
                  onFetchApps={fetchAllApps}
                  getAppName={draftAppName}
                  disabled={isSaving}
                />
              </div>
            </>
          ) : (
            <>
              <section>
                <h2 className="text-h2 font-medium text-text-icon-3">Prompt</h2>
                <p className="mt-1 text-bodyR text-text-icon-5 whitespace-pre-wrap break-words">
                  {currentPrompt?.text || 'No instructions added'}
                </p>
              </section>
              <section>
                <h2 className="text-h2 font-medium text-text-icon-3">Model</h2>
                <p className="mt-1 text-bodyS text-text-icon-5">
                  {refinementModelLabel(currentPrompt?.model)}
                </p>
              </section>
              <section>
                <h2 className="text-h2 font-medium text-text-icon-3">Apply when using</h2>
                {displayAppBundleIds.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-y-2">
                    {displayAppBundleIds.map((bundleId) => (
                      <Chip key={bundleId} size="small">
                        {displayAppName(bundleId)}
                      </Chip>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-bodyS text-text-icon-3">No apps assigned</p>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    )
  }
)

PromptForm.displayName = 'PromptForm'

export default PromptForm
