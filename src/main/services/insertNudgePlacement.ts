import type { InsertNudgeState } from '@common/types/insertNudge'

export interface NudgeRect {
  x: number
  y: number
  width: number
  height: number
}

// Room for the card with a long app name, plus a margin so its shadow is never cut off by the
// window edge.
export const INSERT_NUDGE_SIZE = { width: 380, height: 64, bottomMargin: 24 } as const

/**
 * Where the nudge should be, or null to leave it where it is. A hidden nudge and every new
 * "Ready" state follow the display the person is using now; an update to a visible nudge for the
 * same dictation (Ready → Inserted) stays put so it does not jump under the cursor.
 */
export const placeInsertNudge = (
  state: InsertNudgeState,
  visible: boolean,
  cursorWorkArea: NudgeRect
): NudgeRect | null => {
  if (visible && state.kind !== 'waiting') return null
  const { width, height, bottomMargin } = INSERT_NUDGE_SIZE
  return {
    x: Math.round(cursorWorkArea.x + (cursorWorkArea.width - width) / 2),
    y: Math.round(cursorWorkArea.y + cursorWorkArea.height - height - bottomMargin),
    width,
    height
  }
}
