import assert from 'node:assert/strict'
import test from 'node:test'

import { placeInsertNudge } from '../src/main/services/insertNudgePlacement.ts'

const displayA = { x: 0, y: 0, width: 1440, height: 875 }
const displayB = { x: 1440, y: 0, width: 2560, height: 1415 }

test('a new Ready nudge appears on the display in use, even while an older nudge is showing', () => {
  const first = placeInsertNudge({ kind: 'waiting', appName: 'ChatGPT' }, false, displayA)
  assert.ok(first && first.x < displayA.x + displayA.width)

  // The person moved to display B; the older text was copied and a newer one now waits.
  const next = placeInsertNudge({ kind: 'waiting', appName: 'Claude' }, true, displayB)
  assert.ok(next)
  assert.ok(next.x >= displayB.x && next.x + next.width <= displayB.x + displayB.width)
  assert.ok(next.y + next.height <= displayB.y + displayB.height)
})

test('confirming the same dictation does not move a visible nudge', () => {
  assert.equal(placeInsertNudge({ kind: 'inserted', appName: 'ChatGPT' }, true, displayB), null)
  assert.ok(placeInsertNudge({ kind: 'copied' }, false, displayB))
})
