import type { SessionStopAction } from '@common/types/transcriptionSession'

export type TranscriptionDestination = 'review' | 'focused-review-editor-insert' | 'external-insert'

/** Explicit Review is never reinterpreted; only Insert can target the existing Review editor. */
export const resolveTranscriptionDestination = (
  action: SessionStopAction,
  editorWasFocused: boolean,
  editorIsFocusedAndVisible: boolean
): TranscriptionDestination => {
  if (action === 'review') return 'review'
  return editorWasFocused && editorIsFocusedAndVisible
    ? 'focused-review-editor-insert'
    : 'external-insert'
}
