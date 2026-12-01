import assert from 'node:assert/strict'
import test from 'node:test'

import { createHistorySelectionRequestTracker } from '../src/renderer/contexts/historySelection.ts'
import {
  handleProviderSettingsModalKeyDown,
  restoreProviderSettingsModalFocus,
  type FocusTarget,
  type ModalKeyEvent
} from '../src/renderer/components/ui/providerSettingsModalFocus.ts'

test('History selection ignores a stale response after a newer selection', () => {
  const tracker = createHistorySelectionRequestTracker()
  const requestA = tracker.begin('A')
  const requestB = tracker.begin('B')

  assert.equal(tracker.isCurrent(requestA), false)
  assert.equal(tracker.isCurrent(requestB), true)

  tracker.invalidate()
  assert.equal(tracker.isCurrent(requestB), false)
})

test('History refresh retains a newer pending selection instead of reloading the stale item', () => {
  const tracker = createHistorySelectionRequestTracker()
  tracker.begin('A')
  const pendingB = tracker.begin('B')

  const refreshId = tracker.latestRequestedId()
  assert.equal(refreshId, 'B')
  const refreshB = tracker.begin(refreshId)

  assert.equal(tracker.isCurrent(pendingB), false)
  assert.equal(tracker.isCurrent(refreshB), true)
  assert.notEqual(refreshId, 'A')
})

test('provider settings modal traps Tab, closes on Escape, and restores opener focus', () => {
  const focused: string[] = []
  const createTarget = (name: string): FocusTarget => ({ focus: () => focused.push(name) })
  const first = createTarget('first')
  const last = createTarget('last')
  const dialog = createTarget('dialog')
  const opener = createTarget('opener')
  let preventCount = 0
  let closeCount = 0
  const keyEvent = (key: string, shiftKey = false): ModalKeyEvent => ({
    key,
    shiftKey,
    preventDefault: () => {
      preventCount += 1
    }
  })

  handleProviderSettingsModalKeyDown({
    event: keyEvent('Tab'),
    activeElement: last,
    focusableElements: [first, last],
    dialog,
    onClose: () => {
      closeCount += 1
    }
  })
  handleProviderSettingsModalKeyDown({
    event: keyEvent('Tab', true),
    activeElement: first,
    focusableElements: [first, last],
    dialog,
    onClose: () => {
      closeCount += 1
    }
  })
  handleProviderSettingsModalKeyDown({
    event: keyEvent('Escape'),
    activeElement: first,
    focusableElements: [first, last],
    dialog,
    onClose: () => {
      closeCount += 1
    }
  })
  restoreProviderSettingsModalFocus(opener)

  assert.deepEqual(focused, ['first', 'last', 'opener'])
  assert.equal(preventCount, 3)
  assert.equal(closeCount, 1)
})
