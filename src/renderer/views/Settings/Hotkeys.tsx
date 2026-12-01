import {
  useEffect,
  useRef,
  useState,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject
} from 'react'

import type {
  ShortcutAction,
  ShortcutBindingSnapshot,
  ShortcutRegistrationState,
  ShortcutSnapshot
} from '@common/types/shortcuts'
import { RECORDING_ACTION_COPY } from '@common/recordingActionCopy'
import { captureShortcut, formatAcceleratorLabel } from '@common/shortcutCapture'
import Badge from '@renderer/components/ui/Badge'
import PrimaryButton from '@renderer/components/ui/PrimaryButton'
import SecondaryButton from '@renderer/components/ui/SecondaryButton'

/**
 * Stop & Insert has no row of its own: it shares the Start key, so the two are
 * presented as one toggle and the pair is kept in step by the main process.
 */
type DisplayedShortcutAction = Exclude<ShortcutAction, 'stop-insert'>

const DISPLAYED_ACTIONS: readonly DisplayedShortcutAction[] = ['start', 'stop-review', 'cancel']

const isDisplayedAction = (action: ShortcutAction): action is DisplayedShortcutAction =>
  (DISPLAYED_ACTIONS as readonly ShortcutAction[]).includes(action)

interface RegistrationProblem {
  badge: string
  message: string
}

/**
 * Only genuinely broken registrations are drawn. `inactive` is the ordinary,
 * correct state for the three recording-scoped bindings while idle, and it is
 * also what Start reports during a capture suspension and a live recording, so
 * surfacing it would mean a constant false alarm.
 */
const REGISTRATION_PROBLEMS: Partial<Record<ShortcutRegistrationState, RegistrationProblem>> = {
  conflict: {
    badge: 'In use',
    message: 'Another app is using this shortcut. Choose a different shortcut.'
  },
  unavailable: {
    badge: 'Not accepted',
    message: 'macOS did not accept this shortcut. Choose a different shortcut.'
  },
  invalid: {
    badge: 'Unsupported',
    message: 'This shortcut is not supported. Choose a different shortcut.'
  }
}

const INCOMPLETE_CHORD_HINT = 'Hold your modifiers and press one more key to finish this shortcut.'

const Hotkeys: FC = () => {
  const [snapshot, setSnapshot] = useState<ShortcutSnapshot | null>(null)
  const [editing, setEditing] = useState<ShortcutAction | null>(null)
  const [captured, setCaptured] = useState('')
  const [partial, setPartial] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const captureRef = useRef<HTMLButtonElement>(null)
  // Refs, not state: the unmount cleanup and the snapshot subscription below are
  // both created once with `[]` deps and must still see live values.
  const suspensionToken = useRef<number | null>(null)
  const mounted = useRef(true)
  const editingRef = useRef<ShortcutAction | null>(null)
  const exitEditRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    const load = async (): Promise<void> => {
      try {
        setSnapshot(await window.api.getSettingsShortcuts())
      } catch {
        setError('Keyboard shortcuts are unavailable right now.')
      }
    }
    void load()
    return window.api.onSettingsShortcutsChanged((next) => {
      setSnapshot(next)
      // The editor may stay open only while main confirms the suspension is
      // live. Main can end it on its own: a recording started from the tray
      // force-releases it, and the main-owned expiry resumes after a minute.
      // Either way the global bindings are armed again, so a box left open
      // would hold a stale token while Start silently began a recording behind
      // the window - the exact defect this pass exists to remove. A failed save
      // publishes nothing and keeps the suspension, so the editor survives it.
      if (next.phase !== 'capture-suspended' && editingRef.current !== null) exitEditRef.current()
    })
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const token = suspensionToken.current
      suspensionToken.current = null
      // Last chance to re-arm the global bindings. The resulting snapshot has
      // nowhere left to go, so it is deliberately dropped; main's expiry and
      // window-destroy resumes are the backstop if even this is missed.
      if (token !== null) {
        void window.api.resumeShortcutsAfterCapture(token).catch(() => undefined)
      }
    }
  }, [])

  useEffect(() => {
    if (editing) captureRef.current?.focus()
  }, [editing])

  const resume = async (): Promise<void> => {
    const token = suspensionToken.current
    if (token === null) return
    suspensionToken.current = null
    try {
      setSnapshot(await window.api.resumeShortcutsAfterCapture(token))
    } catch {
      // Main expires a suspension on its own, so a failed resume is not fatal
      // and must not replace a more useful message already on screen.
    }
  }

  const exitEdit = (): void => {
    setEditing(null)
    setCaptured('')
    setPartial('')
    void resume()
  }

  // The `[]`-deps subscription above reaches the current edit state and exit
  // through refs rather than re-subscribing on every keystroke.
  useEffect(() => {
    editingRef.current = editing
    exitEditRef.current = exitEdit
  })

  /**
   * Electron delivers a registered global accelerator regardless of focus, so
   * without this the current Start binding would start a recording behind the
   * Settings window and `preventDefault` could not stop it.
   */
  const beginEdit = async (binding: ShortcutBindingSnapshot): Promise<void> => {
    setError(null)
    try {
      const result = await window.api.suspendShortcutsForCapture()
      if (!mounted.current) {
        // Unmounted mid-invoke: the cleanup already ran with no token to release,
        // so this suspension would otherwise hold until main's expiry.
        if (result.status === 'suspended') {
          void window.api.resumeShortcutsAfterCapture(result.token).catch(() => undefined)
        }
        return
      }
      setSnapshot(result.snapshot)
      if (result.status === 'error') {
        setError(result.message)
        return
      }
      suspensionToken.current = result.token
      setEditing(binding.action)
      setCaptured(binding.accelerator)
      setPartial('')
    } catch {
      setError('Could not pause shortcuts for editing. Please try again.')
    }
  }

  const capture = (event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    // Tab keeps its default so focus moves on naturally; edit mode ends with it.
    if (event.key === 'Tab') {
      exitEdit()
      return
    }
    event.preventDefault()
    // Escape cancels the capture rather than being recorded, matching onboarding.
    if (event.key === 'Escape') {
      exitEdit()
      return
    }
    const result = captureShortcut(event.nativeEvent)
    if (result.status === 'complete') {
      setCaptured(result.accelerator)
      setPartial('')
      return
    }
    if (result.status === 'modifiers-only') {
      // Not yet a chord main would accept, so the candidate is withdrawn while
      // the held modifiers are echoed back.
      setCaptured('')
      setPartial(result.modifiers)
    }
    // `unsupported` keeps the current candidate and keeps capturing.
  }

  const save = async (): Promise<void> => {
    if (!editing || !captured) return
    setPending(true)
    setError(null)
    try {
      const result = await window.api.updateSettingsShortcut(editing, captured)
      setSnapshot(result.snapshot)
      if (result.status === 'error') {
        setError(result.message)
        return
      }
      exitEdit()
    } catch {
      setError('Could not update this shortcut. Please try again.')
    } finally {
      setPending(false)
    }
  }

  const reset = async (): Promise<void> => {
    setPending(true)
    setError(null)
    try {
      const result = await window.api.resetSettingsShortcuts()
      setSnapshot(result.snapshot)
      if (result.status === 'error') setError(result.message)
      else exitEdit()
    } catch {
      setError('Could not reset keyboard shortcuts. Please try again.')
    } finally {
      setPending(false)
    }
  }

  if (!snapshot)
    return <div className="text-bodyS text-text-icon-3">Loading keyboard shortcuts…</div>
  const recording = snapshot.phase === 'session-live'
  const bindings = snapshot.bindings.filter((binding) => isDisplayedAction(binding.action))

  return (
    <div className="space-y-3">
      {recording && (
        <p className="text-bodyS text-text-icon-3" role="status">
          Shortcuts can’t be changed during an active dictation
        </p>
      )}
      <div className="overflow-hidden rounded-[10px] border border-border-1 bg-container-1">
        {bindings.map((binding, index) => (
          <ShortcutRow
            key={binding.action}
            binding={binding}
            last={index === bindings.length - 1}
            editing={editing === binding.action}
            captured={captured}
            partial={partial}
            pending={pending}
            disabled={recording}
            captureRef={captureRef}
            onCapture={capture}
            onEdit={() => void beginEdit(binding)}
            onCancel={exitEdit}
            onSave={() => void save()}
          />
        ))}
      </div>
      {error && (
        <p className="text-bodyS text-text-icon-5" role="alert">
          {error}
        </p>
      )}
      <SecondaryButton size="small" disabled={pending || recording} onClick={() => void reset()}>
        Reset to defaults
      </SecondaryButton>
    </div>
  )
}

const ShortcutRow: FC<{
  binding: ShortcutBindingSnapshot
  last: boolean
  editing: boolean
  captured: string
  partial: string
  pending: boolean
  disabled: boolean
  captureRef: RefObject<HTMLButtonElement>
  onCapture: (event: ReactKeyboardEvent<HTMLButtonElement>) => void
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
}> = ({
  binding,
  last,
  editing,
  captured,
  partial,
  pending,
  disabled,
  captureRef,
  onCapture,
  onEdit,
  onCancel,
  onSave
}) => {
  const problem = REGISTRATION_PROBLEMS[binding.registration]
  const incomplete = !captured && partial !== ''
  const captureLabel = captured || partial

  return (
    <div
      className={`flex items-center justify-between gap-4 px-4 py-3 ${last ? '' : 'border-b border-border-1'}`}
    >
      <div className="min-w-0">
        <div className="text-bodyR text-text-icon-5">
          {RECORDING_ACTION_COPY[binding.action].label}
        </div>
        <div className="truncate text-bodyS text-text-icon-3">
          {RECORDING_ACTION_COPY[binding.action].description}
        </div>
        {problem && (
          <div className="mt-1 flex items-start gap-2">
            <Badge size="small">{problem.badge}</Badge>
            <span className="text-bodyS text-text-icon-3">{problem.message}</span>
          </div>
        )}
      </div>
      {editing ? (
        // A disabled Save dispatches no mousedown of its own, so the guard also
        // sits on the cluster: a press anywhere here keeps focus on the capture
        // box instead of blurring it straight into an exit.
        <div
          className="flex shrink-0 flex-col items-end gap-1"
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              ref={captureRef}
              onKeyDown={onCapture}
              onBlur={onCancel}
              aria-label={`Set ${RECORDING_ACTION_COPY[binding.action].label} shortcut`}
              className="min-w-24 rounded-md border border-border-2 bg-container-2 px-2 py-1 text-center font-mono text-bodyS text-text-icon-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-1"
            >
              {captureLabel ? formatAcceleratorLabel(captureLabel) : 'Press keys…'}
            </button>
            {/* Blur ends edit mode, so these must not take focus off the capture box. */}
            <PrimaryButton
              disabled={!captured || pending}
              onMouseDown={(event) => event.preventDefault()}
              onClick={onSave}
            >
              Save
            </PrimaryButton>
            <SecondaryButton onMouseDown={(event) => event.preventDefault()} onClick={onCancel}>
              Cancel
            </SecondaryButton>
          </div>
          {incomplete && <p className="text-bodyS text-text-icon-3">{INCOMPLETE_CHORD_HINT}</p>}
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-3">
          <kbd className="rounded-md border border-border-2 bg-container-2 px-2 py-1 font-mono text-bodyS text-text-icon-5">
            {binding.displayLabel}
          </kbd>
          <SecondaryButton disabled={disabled || pending} onClick={onEdit}>
            Edit
          </SecondaryButton>
        </div>
      )}
    </div>
  )
}

export default Hotkeys
