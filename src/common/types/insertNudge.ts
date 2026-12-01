/**
 * What the insert nudge shows after Stop & Insert when the person has moved to another app.
 * `appName` is the app the dictation was meant for; it is null when macOS did not report a name.
 */
export type InsertNudgeState =
  | {
      kind: 'waiting'
      appName: string | null
      /** Whether the text waits for the app or for the specific text box. */
      returnTo: 'app' | 'field'
    }
  | { kind: 'inserted'; appName: string | null }
  | { kind: 'copied' }

/** Insert at the cursor, copy to the clipboard, or close the pill and stop waiting. */
export type InsertNudgeAction = 'insert-now' | 'copy' | 'dismiss'

export interface InsertNudgeActionPayload {
  action: InsertNudgeAction
}

export const isInsertNudgeActionPayload = (value: unknown): value is InsertNudgeActionPayload =>
  typeof value === 'object' &&
  value !== null &&
  Object.keys(value).length === 1 &&
  ((value as InsertNudgeActionPayload).action === 'insert-now' ||
    (value as InsertNudgeActionPayload).action === 'copy' ||
    (value as InsertNudgeActionPayload).action === 'dismiss')
