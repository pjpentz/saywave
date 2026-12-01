import type { InsertNudgeState } from './types/insertNudge'

const FALLBACK_APP_NAME = 'the original app'

/** Single source for the words on the insert pill. */
export const getInsertNudgeText = (state: InsertNudgeState): string => {
  switch (state.kind) {
    case 'waiting':
      return `Ready for ${state.appName ?? FALLBACK_APP_NAME}`
    case 'inserted':
      return `Inserted into ${state.appName ?? FALLBACK_APP_NAME}`
    case 'copied':
      return 'Copied · ⌘V to paste'
  }
}

export const INSERT_NUDGE_INSERT_LABEL = 'Insert'
export const INSERT_NUDGE_COPY_LABEL = 'Copy'
export const INSERT_NUDGE_DISMISS_LABEL = 'Dismiss'
