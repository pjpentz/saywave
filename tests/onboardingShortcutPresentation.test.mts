import assert from 'node:assert/strict'
import test from 'node:test'

import { isStartShortcutBlocked } from '../src/common/types/shortcuts.ts'

test('the onboarding shortcut warning is suppressed while the practice session owns hotkeys', () => {
  assert.equal(
    isStartShortcutBlocked({ phase: 'session-live', bindings: [], startUsable: false }),
    false
  )
  assert.equal(isStartShortcutBlocked({ phase: 'idle', bindings: [], startUsable: false }), true)
})
