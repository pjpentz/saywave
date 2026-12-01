import { useEffect, useState, type FC } from 'react'
import { LockKeyhole } from 'lucide-react'

import type {
  SettingsOpenAiCredentialSnapshot,
  SettingsOpenAiCredentialStatus
} from '@common/types/settingsCredential'
import { PRODUCT_NAME } from '@common/product'
import PrimaryButton from '@renderer/components/ui/PrimaryButton'
import SecondaryButton from '@renderer/components/ui/SecondaryButton'

/**
 * `unknown` is not a checked state and never becomes one by itself: the key
 * status is persisted metadata, and reading the Keychain to resolve it would be
 * a passive secret read. It only means the profile predates that metadata, so the
 * copy says what is actually known rather than implying a pending check.
 */
const HEADLINE: Readonly<Record<SettingsOpenAiCredentialStatus, string>> = {
  'not-configured': 'No API key',
  configured: 'Stored securely',
  unknown: 'A key may still be saved on this Mac'
}

const DETAIL: Readonly<Record<SettingsOpenAiCredentialStatus, string>> = {
  configured: 'Kept in macOS keychain',
  unknown: `${PRODUCT_NAME} can't check it without reading your keychain. Add a key to replace it, or remove it.`,
  'not-configured': 'Used for transcription and transforms'
}

const Providers: FC = () => {
  const [snapshot, setSnapshot] = useState<SettingsOpenAiCredentialSnapshot | null>(null)
  const [entry, setEntry] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [pending, setPending] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        setSnapshot(await window.api.getSettingsOpenAiCredential())
      } catch {
        setError('Could not load OpenAI API key status.')
      }
    }
    void load()
    return window.api.onSettingsOpenAiCredentialChanged(setSnapshot)
  }, [])
  const save = async (): Promise<void> => {
    if (!apiKey.trim()) return
    setPending(true)
    setError(null)
    try {
      const result = await window.api.validateAndSaveSettingsOpenAiKey(apiKey)
      setSnapshot(result.snapshot)
      if (result.status === 'error') {
        setError(result.message)
        return
      }
      setApiKey('')
      setEntry(false)
    } catch {
      setError('Could not validate and save this API key.')
    } finally {
      setPending(false)
    }
  }
  const remove = async (): Promise<void> => {
    setPending(true)
    setError(null)
    try {
      const result = await window.api.deleteSettingsOpenAiKey()
      setSnapshot(result.snapshot)
      if (result.status === 'error') setError(result.message)
      else {
        setConfirmDelete(false)
        setEntry(false)
      }
    } catch {
      setError('Could not delete this API key.')
    } finally {
      setPending(false)
    }
  }
  const status = snapshot?.status
  const hint = status === 'configured' ? (snapshot?.hint ?? null) : null
  return (
    <div className="overflow-hidden rounded-[10px] border border-border-1 bg-container-1">
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        {/* Until the snapshot arrives no state is known, so nothing is claimed. */}
        <div className="min-w-0">
          <div className="text-bodyR text-text-icon-5">
            {status ? (hint ?? HEADLINE[status]) : 'Checking saved key…'}
          </div>
          {status && hint ? (
            <div className="flex items-start gap-1 text-bodyS text-text-icon-3">
              {/* 1.5px offset optically centers the 13px glyph on the first 16px text line. */}
              <LockKeyhole size={13} aria-hidden="true" className="mt-[1.5px] flex-none" />
              <span>Stored securely in your macOS keychain</span>
            </div>
          ) : (
            status && <div className="text-bodyS text-text-icon-3">{DETAIL[status]}</div>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {status === 'configured' ? (
            <>
              <SecondaryButton
                onClick={() => {
                  setEntry(true)
                  setError(null)
                }}
              >
                Replace
              </SecondaryButton>
              <SecondaryButton onClick={() => setConfirmDelete(true)}>Delete</SecondaryButton>
            </>
          ) : status === 'unknown' ? (
            <>
              <SecondaryButton
                onClick={() => {
                  setEntry(true)
                  setError(null)
                }}
              >
                Add API key
              </SecondaryButton>
              <SecondaryButton onClick={() => setConfirmDelete(true)}>
                Remove saved key
              </SecondaryButton>
            </>
          ) : (
            <SecondaryButton onClick={() => setEntry(true)}>Add API key</SecondaryButton>
          )}
        </div>
      </div>
      {entry && (
        <div className="border-t border-border-1 px-4 py-3">
          <label className="block text-bodyS text-text-icon-5" htmlFor="settings-openai-key">
            API key
          </label>
          <div className="mt-2 flex gap-2">
            <input
              id="settings-openai-key"
              type="password"
              placeholder="sk-…"
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.target.value)
                setError(null)
              }}
              className={`min-w-0 flex-1 rounded-md border bg-container-2 px-3 py-2 text-bodyR ${
                error ? 'border-status-error' : 'border-border-2'
              } text-text-icon-5`}
            />
            <PrimaryButton disabled={!apiKey.trim() || pending} onClick={() => void save()}>
              {pending ? 'Validating…' : 'Save key'}
            </PrimaryButton>
            <SecondaryButton
              onClick={() => {
                setEntry(false)
                setApiKey('')
                setError(null)
              }}
            >
              Cancel
            </SecondaryButton>
          </div>
        </div>
      )}
      {confirmDelete && (
        <div className="border-t border-border-1 px-4 py-3">
          <p className="text-bodyS text-text-icon-3">
            {status === 'unknown'
              ? `Remove any OpenAI API key ${PRODUCT_NAME} saved on this Mac? Your key is not revoked at OpenAI.`
              : 'Delete this OpenAI API key? This can’t be undone.'}
          </p>
          <div className="mt-2 flex gap-2">
            <SecondaryButton onClick={() => setConfirmDelete(false)}>Cancel</SecondaryButton>
            <PrimaryButton disabled={pending} onClick={() => void remove()}>
              {pending ? 'Deleting…' : 'Delete'}
            </PrimaryButton>
          </div>
        </div>
      )}
      {error && (
        <p className="px-4 pb-3 text-bodyS text-status-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export default Providers
