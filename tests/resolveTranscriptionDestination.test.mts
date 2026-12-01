import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveTranscriptionDestination } from '../src/main/features/transcription/resolveTranscriptionDestination.ts'

test('explicit Review always remains Review for every editor focus combination', () => {
  for (const editorWasFocused of [false, true]) {
    for (const editorIsFocusedAndVisible of [false, true]) {
      assert.equal(
        resolveTranscriptionDestination('review', editorWasFocused, editorIsFocusedAndVisible),
        'review'
      )
    }
  }
})

test('Insert targets the Review editor only when both editor focus flags are true', () => {
  const cases = [
    [false, false, 'external-insert'],
    [false, true, 'external-insert'],
    [true, false, 'external-insert'],
    [true, true, 'focused-review-editor-insert']
  ] as const
  for (const [editorWasFocused, editorIsFocusedAndVisible, expected] of cases) {
    assert.equal(
      resolveTranscriptionDestination('insert', editorWasFocused, editorIsFocusedAndVisible),
      expected
    )
  }
})
