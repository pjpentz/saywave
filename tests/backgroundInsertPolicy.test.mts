import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyBackgroundWrite,
  isEligibleForBackgroundInsert,
  type FocusedControlFacts
} from '../src/main/features/transcription/BackgroundInsertPolicy.ts'

const nativeField: FocusedControlFacts = {
  role: 'AXTextArea',
  subrole: null,
  valueReadable: true,
  selectionReadable: true,
  selectedTextSettable: true,
  ancestorRoles: ['AXScrollArea', 'AXWindow', 'AXApplication'],
  reachedApplication: true
}

test('a standard native text field with known ancestry can take a background write', () => {
  assert.equal(isEligibleForBackgroundInsert(nativeField), true)
})

test('browser, Electron, password, and partially known fields never take a background write', () => {
  const rejected: Array<[string, FocusedControlFacts]> = [
    [
      'inside a web page',
      { ...nativeField, ancestorRoles: ['AXGroup', 'AXWebArea', 'AXWindow', 'AXApplication'] }
    ],
    // A failed parent lookup or an exhausted walk could hide a web area above the field.
    ['ancestry unknown', { ...nativeField, ancestorRoles: ['AXGroup'], reachedApplication: false }],
    ['password field', { ...nativeField, role: 'AXTextField', subrole: 'AXSecureTextField' }],
    ['not a text control', { ...nativeField, role: 'AXButton' }],
    ['caret unreadable', { ...nativeField, selectionReadable: false }],
    ['not writable', { ...nativeField, selectedTextSettable: false }]
  ]
  for (const [name, facts] of rejected) {
    assert.equal(isEligibleForBackgroundInsert(facts), false, name)
  }
})

test('only the exact expected text at the caret counts as inserted', () => {
  assert.equal(
    classifyBackgroundWrite(
      { before: 'Hi !', after: 'Hi there!', selectionLocation: 3, selectionLength: 0 },
      'there'
    ),
    'inserted'
  )
  // Replacing a selection with the same words is still a successful write, not "nothing happened".
  assert.equal(
    classifyBackgroundWrite(
      { before: 'say hello', after: 'say hello', selectionLocation: 4, selectionLength: 5 },
      'hello'
    ),
    'inserted'
  )
})

test('an unchanged field allows the wait-and-return path; anything unexpected copies instead', () => {
  assert.equal(
    classifyBackgroundWrite(
      { before: 'draft', after: 'draft', selectionLocation: 5, selectionLength: 0 },
      ' more'
    ),
    'unchanged'
  )
  // The field contains the dictation, but not where it was expected: pasting again could
  // duplicate it.
  assert.equal(
    classifyBackgroundWrite(
      { before: 'draft', after: ' more draft!', selectionLocation: 5, selectionLength: 0 },
      ' more'
    ),
    'uncertain'
  )
  assert.equal(
    classifyBackgroundWrite(
      { before: 'draft', after: null, selectionLocation: 5, selectionLength: 0 },
      ' more'
    ),
    'uncertain'
  )
})
