import type { ShortcutAction } from './types/shortcuts'

/**
 * Single source for the words attached to the four dictation actions.
 *
 * `label` is what a person reads on a control; `description` is the explicit
 * consequence, shown where there is room for a sentence; `accessibleLabel`
 * always names the destination because a screen-reader user cannot infer it
 * from an adjacent control.
 */
export interface RecordingActionCopy {
  label: string
  description: string
  accessibleLabel: string
}

export const RECORDING_ACTION_COPY: Readonly<Record<ShortcutAction, RecordingActionCopy>> = {
  start: {
    label: 'Toggle dictation',
    description: 'Starts dictation, then stops and inserts text when you press it again',
    accessibleLabel: 'Toggle dictation'
  },
  'stop-insert': {
    label: 'Insert text',
    description: 'Stops dictation and inserts text into the active app',
    accessibleLabel: 'Stop dictation and insert text'
  },
  'stop-review': {
    label: 'Stop & review',
    description: 'Stops dictation and opens the text in Review',
    accessibleLabel: 'Stop dictation and review text'
  },
  cancel: {
    label: 'Cancel dictation',
    description: 'Discards the current dictation',
    accessibleLabel: 'Cancel dictation'
  }
} as const

/**
 * The menu bar only ever starts a dictation, so it says Start rather than the
 * Toggle wording the Settings shortcut row uses for the same key.
 */
export const MENU_BAR_START_LABEL = 'Start dictation'
export const MENU_BAR_TRY_LABEL = 'Try dictation'
export const MENU_BAR_COPY_LAST_TRANSCRIPT_LABEL = 'Copy last transcript'
