import { useEffect, useState, type FC } from 'react'
import { Check, Copy, X } from 'lucide-react'

import {
  getInsertNudgeText,
  INSERT_NUDGE_COPY_LABEL,
  INSERT_NUDGE_DISMISS_LABEL,
  INSERT_NUDGE_INSERT_LABEL
} from '@common/insertNudgeCopy'
import type { InsertNudgeAction, InsertNudgeState } from '@common/types/insertNudge'

const send = (action: InsertNudgeAction): void => window.api.sendInsertNudgeAction(action)

const InsertNudge: FC = () => {
  const [state, setState] = useState<InsertNudgeState | null>(null)

  useEffect(() => {
    let active = true
    const unsubscribe = window.api.onInsertNudgeState((next) => setState(next))
    void window.api
      .getInsertNudgeState()
      .then((initial) => {
        // A pushed update may already have arrived; never overwrite it with the older snapshot.
        if (active && initial) setState((current) => current ?? initial)
      })
      .catch(() => undefined)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  if (!state) return null
  const waiting = state.kind === 'waiting'

  // A rounded rectangle with square-cornered buttons, so it never reads as the round recording pill.
  // Its colors are inverted like the tooltips (dark in light mode, light in dark mode) so it stands
  // out over whatever app is underneath. The main action, Insert, sits last as in macOS dialogs.
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-2">
      <div
        role="status"
        aria-live="polite"
        className="flex max-w-full items-center gap-1.5 rounded-xl bg-primary-1 p-1.5 text-bodyS text-text-icon-1 shadow-theme"
      >
        {waiting && (
          <button
            type="button"
            aria-label={INSERT_NUDGE_DISMISS_LABEL}
            title={INSERT_NUDGE_DISMISS_LABEL}
            onClick={() => send('dismiss')}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-icon-1/70 hover:bg-text-icon-1/15 hover:text-text-icon-1 focus:outline-none focus:ring-2 focus:ring-text-icon-1/40"
          >
            <X aria-hidden className="h-3.5 w-3.5" />
          </button>
        )}
        {state.kind === 'inserted' && (
          <Check aria-hidden className="ml-1.5 h-3.5 w-3.5 shrink-0 text-text-icon-1/70" />
        )}
        {state.kind === 'copied' && (
          <Copy aria-hidden className="ml-1.5 h-3.5 w-3.5 shrink-0 text-text-icon-1/70" />
        )}
        <span className={`truncate px-1.5 font-medium text-text-icon-1 ${waiting ? '' : 'py-1'}`}>
          {getInsertNudgeText(state)}
        </span>
        {waiting && (
          <>
            <button
              type="button"
              onClick={() => send('copy')}
              className="h-7 shrink-0 rounded-md bg-text-icon-1/15 px-2.5 text-text-icon-1 hover:bg-text-icon-1/25 focus:outline-none focus:ring-2 focus:ring-text-icon-1/40"
            >
              {INSERT_NUDGE_COPY_LABEL}
            </button>
            <button
              type="button"
              onClick={() => send('insert-now')}
              className="h-7 shrink-0 rounded-md bg-container-1 px-2.5 font-medium text-text-icon-5 hover:bg-container-2 focus:outline-none focus:ring-2 focus:ring-text-icon-1/40"
            >
              {INSERT_NUDGE_INSERT_LABEL}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export default InsertNudge
