import type { FC, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Check, CircleAlert, Copy, Keyboard } from 'lucide-react'

import type { OnboardingLiveProbeSnapshot, OnboardingTryMode } from '@common/types/onboarding'
import { isStartShortcutBlocked } from '@common/types/shortcuts'

import { OnboardingFooter, OnboardingHeader } from './OnboardingFrame'
import {
  shortcutDisplayLabel,
  type OnboardingCopyState,
  type OnboardingTryPhase
} from './onboardingWizard'

interface TryScreenProps {
  mode: OnboardingTryMode
  phase: OnboardingTryPhase
  snapshot: OnboardingLiveProbeSnapshot
  typedText: string
  fullText: string
  error: string | null
  actionError: string | null
  copyState: OnboardingCopyState
  targetRef: React.RefObject<HTMLDivElement>
  primaryRef: React.RefObject<HTMLButtonElement>
  finishing: boolean
  capturingHotkey: boolean
  hotkeyError: string | null
  onBack: () => void
  onDone: () => void
  onRetry: () => void
  onStartCapture: () => void
  onCaptureKey: (event: ReactKeyboardEvent<HTMLButtonElement>) => void
  onCopy: () => void
}

export const OnboardingTryScreen: FC<TryScreenProps> = ({
  mode,
  phase,
  snapshot,
  typedText,
  fullText,
  error,
  actionError,
  copyState,
  targetRef,
  primaryRef,
  finishing,
  capturingHotkey,
  hotkeyError,
  onBack,
  onDone,
  onRetry,
  onStartCapture,
  onCaptureKey,
  onCopy
}) => {
  const waitingJob = snapshot.models.jobs.find((job) => job.selected)
  const startHotkeyLabel = shortcutDisplayLabel(snapshot, 'start')
  const stopHotkeyLabel = shortcutDisplayLabel(
    snapshot,
    mode === 'review' ? 'stop-review' : 'stop-insert'
  )
  const hotkeyBlocked = isStartShortcutBlocked(snapshot.hotkeys)
  const live = ['starting', 'listening', 'transcribing', 'finalizing', 'typing'].includes(phase)
  const transcribing = phase === 'transcribing'
  const showCaret = mode === 'insert' && phase !== 'waiting-for-model' && phase !== 'error'
  const instruction = (() => {
    if (hotkeyBlocked) return `${startHotkeyLabel} is taken by another app`
    if (phase === 'waiting-for-model') return `Model downloading — ${waitingJob?.percentage ?? 0}%…`
    if (phase === 'arming' || phase === 'starting') return ''
    if (phase === 'listening') return `Listening — press ${stopHotkeyLabel} to finish`
    if (phase === 'transcribing') return 'Transcribing…'
    if (phase === 'finalizing') return mode === 'review' ? 'Opening Review…' : 'Inserting…'
    if (phase === 'typing') return mode === 'review' ? 'Opening Review…' : 'Inserting…'
    if (phase === 'success') return 'success'
    if (phase === 'error') return 'Practice hit a problem'
    if (phase === 'armed') return 'ready'
    return ''
  })()

  return (
    <section className="onboarding-screen" key="try">
      <div className="onboarding-content onboarding-try-content">
        <OnboardingHeader title="Try it" />
        <div
          className={`onboarding-instruction ${phase === 'success' ? 'onboarding-instruction-success' : ''}`}
          aria-live="polite"
        >
          {instruction === 'ready' ? (
            <>
              <span>Press</span>
              <span className="onboarding-keycap">{startHotkeyLabel}</span>
              <span>and say something</span>
            </>
          ) : null}
          {instruction === 'success' ? (
            <>
              <span className="onboarding-success-mark">
                <Check size={12} strokeWidth={1.5} absoluteStrokeWidth />
              </span>
              <span className="onboarding-success-copy">
                <span className="onboarding-success-label">That’s it</span>
              </span>
            </>
          ) : null}
          {instruction && !['ready', 'success'].includes(instruction) ? (
            <span>{instruction}</span>
          ) : null}
        </div>
        {hotkeyBlocked ? (
          <div className="onboarding-action-card">
            <div className="onboarding-status-line">
              <Keyboard size={15} /> Choose another start shortcut
            </div>
            <button
              type="button"
              className="onboarding-inline-action"
              onClick={onStartCapture}
              onKeyDown={onCaptureKey}
            >
              {capturingHotkey ? 'Press a shortcut…' : 'Rebind shortcut'}
            </button>
            {hotkeyError ? (
              <p className="onboarding-error" role="alert">
                {hotkeyError}
              </p>
            ) : null}
          </div>
        ) : (
          <div
            className={`onboarding-target ${live ? 'onboarding-target-live' : ''} ${transcribing ? 'onboarding-target-transcribing' : ''}`}
          >
            <div className="onboarding-target-header" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <div
              ref={targetRef}
              className="onboarding-target-body"
              role="textbox"
              aria-label="Practice text target"
              aria-readonly={true}
              contentEditable={false}
              suppressContentEditableWarning
              tabIndex={mode === 'insert' ? 0 : -1}
            >
              {!typedText && showCaret ? (
                <span className="onboarding-caret" aria-hidden="true" />
              ) : null}
              {!typedText ? (
                <span className="onboarding-target-placeholder">Your words land here</span>
              ) : (
                <span>{typedText}</span>
              )}
              {typedText && showCaret ? (
                <span className="onboarding-caret" aria-hidden="true" />
              ) : null}
              {mode === 'review' && phase === 'success' && fullText ? (
                <button type="button" className="onboarding-copy" onClick={onCopy}>
                  {copyState === 'copied' ? (
                    'Copied'
                  ) : copyState === 'unavailable' ? (
                    'Copy unavailable'
                  ) : (
                    <>
                      <Copy size={12} /> Copy
                    </>
                  )}
                </button>
              ) : null}
            </div>
          </div>
        )}
        {error ? (
          <div className="onboarding-error" role="alert">
            <CircleAlert size={13} style={{ display: 'inline', marginRight: 5 }} />
            {error}{' '}
            <button type="button" className="onboarding-settings-link" onClick={onRetry}>
              Retry
            </button>
          </div>
        ) : null}
        {actionError ? (
          <p className="onboarding-error" role="alert">
            {actionError}
          </p>
        ) : null}
      </div>
      <OnboardingFooter
        onBack={onBack}
        onPrimary={onDone}
        primaryLabel={finishing ? 'Finishing…' : 'Done'}
        primaryDisabled={finishing}
        primaryRef={primaryRef}
      />
    </section>
  )
}
