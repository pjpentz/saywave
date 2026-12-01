import { useEffect, useState, type FC } from 'react'

import { OPENAI_TRANSCRIPTION_MODEL } from '@common/constants'
import {
  LOCAL_MODEL_PRESENTATIONS,
  type SettingsModelRowSnapshot,
  type SettingsModelSnapshot,
  type SettingsWhisperModelId
} from '@common/types/settingsModels'
import { PRODUCT_NAME } from '@common/product'
import PrimaryButton from '@renderer/components/ui/PrimaryButton'
import SecondaryButton from '@renderer/components/ui/SecondaryButton'

const phaseLabel = (row: SettingsModelRowSnapshot): string | null => {
  if (row.uninstallState === 'uninstalling') return 'Uninstalling…'
  if (row.uninstallState === 'failed') return 'Could not uninstall'
  if (row.job?.phase === 'failed')
    return row.job.errorCode
      ? `Could not install: ${row.job.errorCode.replaceAll('_', ' ').toLowerCase()}`
      : 'Could not install'
  if (row.job && ['queued', 'downloading', 'verifying', 'installing'].includes(row.job.phase))
    return row.job.phase === 'downloading'
      ? `Downloading ${row.job.percentage}%`
      : `${row.job.phase[0].toUpperCase()}${row.job.phase.slice(1)}…`
  // Main publishes `active` only for an installed, valid model, so an uninstalled row can no
  // longer read In use beside its own Install button.
  if (row.active) return 'In use'
  if (row.installed && row.valid) return 'Installed'
  if (row.installed) return 'Unavailable'
  return null
}

/**
 * The uninstall that removed the last usable local model is the only point at which the user must
 * be given a new choice. With no cloud key there is nothing to offer, and the standing Speech to
 * text guidance is the explanation.
 */
const offersCloud = (snapshot: SettingsModelSnapshot): boolean =>
  snapshot.cloud.available &&
  snapshot.selectedModelId !== OPENAI_TRANSCRIPTION_MODEL &&
  !snapshot.rows.some((row) => row.installed && row.valid)

const OfflineModels: FC = () => {
  const [snapshot, setSnapshot] = useState<SettingsModelSnapshot | null>(null)
  const [confirming, setConfirming] = useState<SettingsWhisperModelId | null>(null)
  const [cloudOffer, setCloudOffer] = useState<SettingsWhisperModelId | null>(null)
  const [cloudOfferError, setCloudOfferError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        setSnapshot(await window.api.getSettingsModels())
      } catch {
        setError('Could not load offline models.')
      }
    }
    void load()
    return window.api.onSettingsModelsChanged(setSnapshot)
  }, [])

  const dismissCloudOffer = (): void => {
    setCloudOffer(null)
    setCloudOfferError(null)
  }

  useEffect(() => {
    if (!cloudOffer) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') dismissCloudOffer()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cloudOffer])

  const operate = async (
    kind: 'install' | 'retry' | 'uninstall',
    modelId: SettingsWhisperModelId
  ): Promise<void> => {
    setError(null)
    try {
      const result =
        kind === 'install'
          ? await window.api.startSettingsModelInstall(modelId)
          : kind === 'retry'
            ? await window.api.retrySettingsModelInstall(modelId)
            : await window.api.uninstallSettingsModel(modelId)
      setSnapshot(result.snapshot)
      if (result.status === 'error') setError(result.message)
      // Removing the last usable local model is the only moment the user has to be asked for a
      // new choice. Offering it here keeps the uninstall confirmation to the question it asks.
      else if (kind === 'uninstall' && offersCloud(result.snapshot)) {
        setCloudOfferError(null)
        setCloudOffer(modelId)
      }
    } catch {
      setError('Could not update this offline model. Please try again.')
    } finally {
      setConfirming(null)
    }
  }

  const revealModel = async (modelId: SettingsWhisperModelId): Promise<void> => {
    setError(null)
    try {
      const result = await window.api.revealSettingsModel(modelId)
      if (result.status === 'error') setError(result.message)
    } catch {
      setError('The model file could not be shown.')
    }
  }

  const cancelInstall = async (modelId: SettingsWhisperModelId): Promise<void> => {
    setError(null)
    try {
      const result = await window.api.cancelModelDownload(modelId)
      if (result.status === 'error') setError(result.message ?? null)
    } catch {
      // The job snapshot remains authoritative if the request races its terminal update.
    }
  }

  // Choosing cloud is always an explicit action: it starts uploading recordings to OpenAI, so
  // nothing in this view may select it on the user's behalf.
  const chooseCloud = async (): Promise<void> => {
    setCloudOfferError(null)
    try {
      const result = await window.api.selectSettingsTranscriptionModel(OPENAI_TRANSCRIPTION_MODEL)
      setSnapshot(result.snapshot)
      // A failed selection must leave the offer standing. It is the only action on this row that
      // can still give dictation a model, and there is nothing usable to fall back to, so closing
      // it would take away the retry at the moment it is most needed. The failure is reported
      // inside the popover rather than on the list's error line, which the popover covers.
      if (result.status === 'error') setCloudOfferError(result.message)
      else dismissCloudOffer()
    } catch {
      setCloudOfferError('Could not select GPT Transcribe (cloud). Please try again.')
    }
  }
  if (!snapshot) return <div className="text-bodyS text-text-icon-3">Loading offline models…</div>
  const rows = snapshot.rows
  const usableLocalCount = rows.filter((row) => row.installed && row.valid).length
  // Derived rather than stored, so a finished reinstall, a removed key, or a cloud selection made
  // elsewhere retires the offer without a second state to keep in step.
  const offeringCloudFor = cloudOffer && offersCloud(snapshot) ? cloudOffer : null
  return (
    <div className="space-y-2">
      {/* The card does not clip: the cloud offer is a popover anchored to the row whose model was
          just removed, and `overflow-hidden` here would cut it off exactly as it did the overlay
          tooltips in 3.12. Rows carry no background or overflowing content, so nothing else in
          this card depended on the clip. */}
      <div className="rounded-[10px] border border-border-1 bg-container-1">
        {rows.map((row, index) => (
          <ModelRow
            key={row.modelId}
            row={row}
            last={index === rows.length - 1}
            confirming={confirming === row.modelId}
            lastUsableLocal={row.installed && row.valid && usableLocalCount === 1}
            cloudAvailable={snapshot.cloud.available}
            offeringCloud={offeringCloudFor === row.modelId}
            cloudOfferError={cloudOfferError}
            onConfirm={() => setConfirming(row.modelId)}
            onCancel={() => setConfirming(null)}
            onOperate={operate}
            onCancelInstall={cancelInstall}
            onReveal={revealModel}
            onChooseCloud={chooseCloud}
            onDismissCloud={dismissCloudOffer}
          />
        ))}
      </div>
      {error && (
        <p className="text-bodyS text-text-icon-5" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

const ModelRow: FC<{
  row: SettingsModelRowSnapshot
  last: boolean
  confirming: boolean
  /** Removing this model leaves no usable local model, so dictation needs an explicit next choice. */
  lastUsableLocal: boolean
  cloudAvailable: boolean
  /** This row's uninstall left nothing local, and a cloud key is configured to offer instead. */
  offeringCloud: boolean
  /** A failed cloud selection, reported in the popover so the retry stays beside it. */
  cloudOfferError: string | null
  onConfirm: () => void
  onCancel: () => void
  onOperate: (kind: 'install' | 'retry' | 'uninstall', id: SettingsWhisperModelId) => Promise<void>
  onCancelInstall: (id: SettingsWhisperModelId) => Promise<void>
  onReveal: (id: SettingsWhisperModelId) => Promise<void>
  onChooseCloud: () => Promise<void>
  onDismissCloud: () => void
}> = ({
  row,
  last,
  confirming,
  lastUsableLocal,
  cloudAvailable,
  offeringCloud,
  cloudOfferError,
  onConfirm,
  onCancel,
  onOperate,
  onCancelInstall,
  onReveal,
  onChooseCloud,
  onDismissCloud
}) => {
  const catalog = LOCAL_MODEL_PRESENTATIONS.find((model) => model.modelId === row.modelId)
  const busy =
    row.uninstallState === 'uninstalling' ||
    Boolean(row.job && ['queued', 'downloading', 'verifying', 'installing'].includes(row.job.phase))
  const downloadJob = row.job?.phase === 'downloading' ? row.job : null
  const downloading = downloadJob !== null
  const retry = row.job?.phase === 'failed'
  const statusShownWithAction =
    row.installed &&
    !busy &&
    !retry &&
    row.uninstallState === 'idle' &&
    (!row.job || row.job.phase === 'installed')
  const status = phaseLabel(row)
  return (
    <div className={`relative px-4 py-3 ${last ? '' : 'border-b border-border-1'}`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-52 flex-1">
          <div className="text-bodyR text-text-icon-5">
            {catalog?.name}
            <span className="ml-2 text-bodyS text-text-icon-3">{catalog?.approximateDownload}</span>
          </div>
          {catalog && (
            <div className="mt-1 text-bodyS text-text-icon-3">
              <span aria-label={catalog.speedLabel}>
                Speed{' '}
                <span className="align-middle text-[9px] tracking-[0.08em]">
                  {'●'.repeat(catalog.speed)}
                  {'○'.repeat(3 - catalog.speed)}
                </span>
              </span>
              <span className="ml-3" aria-label={catalog.accuracyLabel}>
                Accuracy{' '}
                <span className="align-middle text-[9px] tracking-[0.08em]">
                  {'●'.repeat(catalog.accuracy)}
                  {'○'.repeat(3 - catalog.accuracy)}
                </span>
              </span>
            </div>
          )}
          {!statusShownWithAction && !downloading && status && (
            <div className="text-bodyS text-text-icon-3">{status}</div>
          )}
          {row.installed && row.valid && (
            <button
              type="button"
              className="mt-1 block w-fit text-bodyS text-text-icon-3 underline underline-offset-2 hover:text-text-icon-5"
              onClick={() => void onReveal(row.modelId)}
            >
              Show in Finder
            </button>
          )}
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-6 gap-y-2">
          {downloading && catalog && (
            <div className="flex w-48 max-w-full flex-col items-start gap-1">
              <span className="w-full whitespace-nowrap text-left text-bodyS text-text-icon-3">
                Downloading {downloadJob.percentage}%
              </span>
              {/* A native <progress> ignores the project palette, so the track and fill are
                  built from tokens and the semantics are declared here. */}
              <div
                className="h-1 w-full min-w-24 overflow-hidden rounded-sm bg-secondary-3"
                role="progressbar"
                aria-label={`${catalog.name} download progress`}
                aria-valuenow={downloadJob.percentage}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-sm bg-text-icon-5 transition-[width] duration-150 ease-linear"
                  style={{ width: `${Math.min(100, Math.max(0, downloadJob.percentage))}%` }}
                />
              </div>
            </div>
          )}
          <div className="shrink-0">
            {confirming ? (
              <div className="flex gap-2">
                <SecondaryButton onClick={onCancel}>Cancel</SecondaryButton>
                <PrimaryButton onClick={() => void onOperate('uninstall', row.modelId)}>
                  Uninstall
                </PrimaryButton>
              </div>
            ) : busy ? (
              downloading ? (
                <SecondaryButton onClick={() => void onCancelInstall(row.modelId)}>
                  Cancel
                </SecondaryButton>
              ) : (
                <span className="text-bodyS text-text-icon-3">Working…</span>
              )
            ) : retry ? (
              <div className="flex gap-2">
                <PrimaryButton onClick={() => void onOperate('retry', row.modelId)}>
                  Retry
                </PrimaryButton>
                {row.installed && <SecondaryButton onClick={onConfirm}>Uninstall</SecondaryButton>}
              </div>
            ) : row.installed ? (
              <div className="flex items-center gap-3">
                <span className="text-bodyS text-text-icon-3">
                  {row.valid ? (row.active ? 'In use' : 'Installed') : 'Unavailable'}
                </span>
                <SecondaryButton onClick={onConfirm}>Uninstall</SecondaryButton>
              </div>
            ) : (
              <SecondaryButton onClick={() => void onOperate('install', row.modelId)}>
                Install
              </SecondaryButton>
            )}
          </div>
        </div>
      </div>
      {confirming && (
        <p className="mt-2 text-bodyS text-text-icon-3">
          Remove this local model from {PRODUCT_NAME}?
          {/* With a cloud key the choice is offered as a popover once the model is actually gone,
              so the confirmation only warns where there will be nothing left to offer. */}
          {lastUsableLocal &&
            !cloudAvailable &&
            ' This is your last local model. Dictation stops until you install another local model or add an OpenAI API key.'}
        </p>
      )}
      {offeringCloud && (
        <div
          className="absolute right-4 top-full z-10 -mt-2 w-[296px] rounded-[10px] border border-border-1 bg-container-1 p-3 shadow-lg"
          role="dialog"
          aria-label="Choose a transcription model"
        >
          <p className="text-bodyS font-medium text-text-icon-5">No local model left</p>
          <p className="mt-1 text-bodyS text-text-icon-3">
            Dictation needs a model. Choose GPT Transcribe to keep dictating; audio from your
            dictations is sent to OpenAI.
          </p>
          {cloudOfferError && (
            <p className="mt-2 text-bodyS text-text-icon-5" role="alert">
              {cloudOfferError}
            </p>
          )}
          {/* Both actions are fixed-height buttons, so their labels must not wrap out of them. */}
          <div className="mt-3 flex justify-end gap-2">
            <SecondaryButton size="small" className="whitespace-nowrap" onClick={onDismissCloud}>
              Not now
            </SecondaryButton>
            <PrimaryButton
              size="small"
              className="whitespace-nowrap"
              onClick={() => void onChooseCloud()}
            >
              Use GPT Transcribe (cloud)
            </PrimaryButton>
          </div>
        </div>
      )}
    </div>
  )
}

export default OfflineModels
