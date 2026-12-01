import { useEffect, useMemo, useState, type FC } from 'react'

import { OPENAI_TRANSCRIPTION_MODEL } from '@common/constants'
import { LOCAL_MODEL_PRESENTATIONS, type SettingsModelSnapshot } from '@common/types/settingsModels'
import Dropdown from '@renderer/components/ui/Dropdown'

const localModelLabel = (modelId: string): string => {
  const catalog = LOCAL_MODEL_PRESENTATIONS.find((model) => model.modelId === modelId)
  return catalog ? `${catalog.name} (local)` : 'Selected model'
}

const SpeechToText: FC = () => {
  const [snapshot, setSnapshot] = useState<SettingsModelSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const refresh = async (): Promise<void> => {
      try {
        setSnapshot(await window.api.getSettingsModels())
      } catch {
        setError('Could not load transcription models.')
      }
    }
    void refresh()
    const unsubscribeModels = window.api.onSettingsModelsChanged(setSnapshot)
    const unsubscribeCredential = window.api.onSettingsOpenAiCredentialChanged(() => void refresh())
    return () => {
      unsubscribeModels()
      unsubscribeCredential()
    }
  }, [])

  const options = useMemo(() => {
    if (!snapshot) return []
    const local = LOCAL_MODEL_PRESENTATIONS.flatMap((model) => {
      const row = snapshot.rows.find((candidate) => candidate.modelId === model.modelId)
      return row?.installed && row.valid
        ? [{ value: model.modelId, label: localModelLabel(model.modelId) }]
        : []
    })
    const cloud = snapshot.cloud.available
      ? [
          {
            value: OPENAI_TRANSCRIPTION_MODEL,
            label: 'GPT Transcribe (cloud)'
          }
        ]
      : []
    return [...local, ...cloud]
  }, [snapshot])
  const selectedInOptions = Boolean(
    snapshot && options.some((option) => option.value === snapshot.selectedModelId)
  )
  const hasLocalOption = options.some((option) => option.value !== OPENAI_TRANSCRIPTION_MODEL)
  // Main owns the selection: it heals an unusable persisted choice to another installed local
  // model and never to cloud. The renderer only ever persists what the user picked, so an
  // in-flight explicit choice cannot be overwritten by a stale automatic one.
  const dropdownOptions = selectedInOptions
    ? options
    : [{ value: '', label: 'Select a model' }, ...options]
  // Nothing local can replace the unusable selection, so cloud is all that is left. Say so instead
  // of leaving an unexplained empty dropdown: choosing it is the user's call because it starts
  // uploading recordings to OpenAI.
  const needsExplicitCloudChoice = Boolean(
    snapshot && !selectedInOptions && !hasLocalOption && snapshot.cloud.available
  )
  const guidance = needsExplicitCloudChoice
    ? 'Your local model is no longer available. Choose GPT Transcribe (cloud) to keep dictating, or install a local model. Cloud transcription sends audio from your dictations to OpenAI.'
    : snapshot && options.length === 0
      ? 'No transcription model is available. Install a local model, or add an OpenAI API key to use GPT Transcribe (cloud).'
      : null

  const select = async (value: string): Promise<void> => {
    if (!value) return
    setSaving(true)
    setError(null)
    try {
      const result = await window.api.selectSettingsTranscriptionModel(value)
      setSnapshot(result.snapshot)
      if (result.status === 'error') setError(result.message)
    } catch {
      setError('Could not select this transcription model.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="overflow-hidden rounded-[10px] border border-border-1 bg-container-1">
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0">
          <div className="text-bodyR text-text-icon-5">Transcription model</div>
          <div className="truncate text-bodyS text-text-icon-3">
            The model Saywave uses to turn speech into text
          </div>
        </div>
        <div className="w-[208px] shrink-0">
          {snapshot ? (
            options.length > 0 ? (
              <Dropdown
                value={selectedInOptions ? snapshot.selectedModelId : ''}
                onChange={(value) => void select(value)}
                options={dropdownOptions}
                disabled={saving}
              />
            ) : (
              <p className="text-right text-bodyS text-text-icon-3" role="status">
                None available
              </p>
            )
          ) : (
            <span className="text-bodyS text-text-icon-3">Loading models…</span>
          )}
        </div>
      </div>
      {guidance && (
        <p className="px-4 pb-3 text-bodyS text-text-icon-3" role="status">
          {guidance}
        </p>
      )}
      {error && (
        <p className="px-4 pb-3 text-bodyS text-text-icon-5" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export default SpeechToText
