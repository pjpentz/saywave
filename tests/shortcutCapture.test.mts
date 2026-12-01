import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  captureShortcut,
  formatAcceleratorLabel,
  type CapturedKeyboardEvent
} from '../src/common/shortcutCapture.ts'
import { DEFAULT_SHORTCUT_VALUES } from '../src/common/types/shortcuts.ts'
import { isValidHotkeyAccelerator } from '../src/common/shortcutAccelerator.ts'

const press = (
  code: string,
  modifiers: Partial<Omit<CapturedKeyboardEvent, 'code'>> = {}
): CapturedKeyboardEvent => ({
  code,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers
})

const acceleratorFor = (
  code: string,
  modifiers: Partial<Omit<CapturedKeyboardEvent, 'code'>> = {}
): string => {
  const capture = captureShortcut(press(code, modifiers))
  assert.equal(capture.status, 'complete')
  return capture.status === 'complete' ? capture.accelerator : ''
}

describe('captureShortcut', () => {
  it('reads the physical key, not the typed character', () => {
    // event.key reported 'å' here on macOS, producing the old 'Alt+Å'.
    assert.equal(acceleratorFor('KeyA', { altKey: true }), 'Option+A')
    // event.key reported '!' here, producing the old 'Shift+!'.
    assert.equal(acceleratorFor('Digit1', { shiftKey: true }), 'Shift+1')
  })

  it('reproduces the shipped Start default exactly', () => {
    assert.equal(acceleratorFor('Space', { altKey: true }), DEFAULT_SHORTCUT_VALUES.start)
    assert.equal(acceleratorFor('Space', { shiftKey: true }), DEFAULT_SHORTCUT_VALUES.stopReview)
    assert.equal(acceleratorFor('Escape'), DEFAULT_SHORTCUT_VALUES.cancel)
  })

  it('keeps Control when Command is also held', () => {
    assert.equal(acceleratorFor('KeyA', { metaKey: true, ctrlKey: true }), 'Command+Control+A')
  })

  it('emits modifiers in the frozen order', () => {
    assert.equal(
      acceleratorFor('KeyA', { shiftKey: true, altKey: true, ctrlKey: true, metaKey: true }),
      'Command+Control+Option+Shift+A'
    )
    assert.equal(acceleratorFor('KeyB', { shiftKey: true, metaKey: true }), 'Command+Shift+B')
    assert.equal(acceleratorFor('KeyB', { altKey: true, ctrlKey: true }), 'Control+Option+B')
  })

  it('accepts the function keys main can register and rejects the rest', () => {
    assert.equal(acceleratorFor('F1', { altKey: true }), 'Option+F1')
    assert.equal(acceleratorFor('F12', { altKey: true }), 'Option+F12')
    assert.deepEqual(captureShortcut(press('F13', { altKey: true })), { status: 'unsupported' })
  })

  it('maps both Enter keys to one spelling', () => {
    assert.equal(acceleratorFor('Enter', { metaKey: true }), 'Command+Enter')
    assert.equal(acceleratorFor('NumpadEnter', { metaKey: true }), 'Command+Enter')
    assert.equal(acceleratorFor('Tab', { metaKey: true }), 'Command+Tab')
  })

  it('reports a held modifier alone as incomplete', () => {
    assert.deepEqual(captureShortcut(press('AltLeft', { altKey: true })), {
      status: 'modifiers-only',
      modifiers: 'Option'
    })
    assert.deepEqual(captureShortcut(press('ShiftLeft', { shiftKey: true, altKey: true })), {
      status: 'modifiers-only',
      modifiers: 'Option+Shift'
    })
    assert.deepEqual(captureShortcut(press('MetaRight', { metaKey: true })), {
      status: 'modifiers-only',
      modifiers: 'Command'
    })
    // A modifier keyup-style event with no flags set still reports no modifiers.
    assert.deepEqual(captureShortcut(press('ControlLeft')), {
      status: 'modifiers-only',
      modifiers: ''
    })
  })

  it('rejects codes outside the allowlist', () => {
    for (const code of [
      'Numpad1',
      'IntlBackslash',
      'ArrowLeft',
      'CapsLock',
      'Backquote',
      'Minus',
      'Unidentified',
      ''
    ]) {
      assert.deepEqual(
        captureShortcut(press(code, { altKey: true })),
        { status: 'unsupported' },
        `expected ${code || '(empty)'} to be unsupported`
      )
    }
  })

  it('returns a bare key so main stays the authority on bare-key policy', () => {
    assert.equal(acceleratorFor('Escape'), 'Escape')
    assert.equal(acceleratorFor('KeyA'), 'A')
  })

  it('produces accelerators main accepts', () => {
    const chords: CapturedKeyboardEvent[] = [
      press('KeyA', { altKey: true }),
      press('Space', { altKey: true }),
      press('Space', { shiftKey: true }),
      press('Digit1', { shiftKey: true }),
      press('Digit0', { metaKey: true }),
      press('KeyA', { metaKey: true, ctrlKey: true }),
      press('KeyA', { metaKey: true, ctrlKey: true, altKey: true, shiftKey: true }),
      press('F1', { metaKey: true }),
      press('F12', { ctrlKey: true }),
      press('Escape', { altKey: true }),
      press('Tab', { ctrlKey: true }),
      press('Enter', { metaKey: true }),
      press('NumpadEnter', { altKey: true, shiftKey: true })
    ]
    for (const chord of chords) {
      const capture = captureShortcut(chord)
      assert.equal(capture.status, 'complete', `${chord.code} should complete`)
      if (capture.status !== 'complete') continue
      assert.equal(
        isValidHotkeyAccelerator(capture.accelerator),
        true,
        `${capture.accelerator} must satisfy main's accelerator syntax`
      )
    }
  })
})

describe('formatAcceleratorLabel', () => {
  it('renders the glyph notation the resting keycap uses', () => {
    assert.equal(formatAcceleratorLabel('Option+Space'), '⌥ Space')
    assert.equal(formatAcceleratorLabel('Command+Control+A'), '⌘ ⌃ A')
    assert.equal(formatAcceleratorLabel('Escape'), 'Esc')
    assert.equal(formatAcceleratorLabel('Shift+Space'), '⇧ Space')
    assert.equal(formatAcceleratorLabel('Command+Control+Option+Shift+A'), '⌘ ⌃ ⌥ ⇧ A')
  })

  it('names keys in Title case beside glyph modifiers and uppercase letters', () => {
    // One rule, no exceptions: modifiers are glyphs, letters are uppercase, and
    // named keys are Title case. `Esc` reads better than the unrecognized ⎋ and
    // than a lone lowercase `esc` sitting next to `Space` and `A`.
    assert.equal(formatAcceleratorLabel('Escape'), 'Esc')
    assert.equal(formatAcceleratorLabel('Option+Escape'), '⌥ Esc')
    assert.equal(formatAcceleratorLabel('Option+Space'), '⌥ Space')
    assert.equal(formatAcceleratorLabel('Command+Tab'), '⌘ Tab')
    assert.equal(formatAcceleratorLabel('Command+Enter'), '⌘ Enter')
    assert.equal(formatAcceleratorLabel('Option+F1'), '⌥ F1')
    assert.equal(formatAcceleratorLabel('Shift+A'), '⇧ A')
  })

  it('renders a partial capture and an empty value', () => {
    assert.equal(formatAcceleratorLabel('Option+Shift'), '⌥ ⇧')
    assert.equal(formatAcceleratorLabel(''), '')
  })

  it('still renders legacy persisted spellings', () => {
    assert.equal(formatAcceleratorLabel('CommandOrControl+A'), '⌘ A')
    assert.equal(formatAcceleratorLabel('CmdOrCtrl+A'), '⌘ A')
    assert.equal(formatAcceleratorLabel('Alt+Space'), '⌥ Space')
    assert.equal(formatAcceleratorLabel('Cmd+Shift+Shift+A'), '⌘ ⇧ A')
  })
})

// Preserve labels for repeated modifiers and legacy stored spellings. Expected
// labels are explicit so the test can detect a regression in the shared rules.
describe('formatAcceleratorLabel modifier de-duplication', () => {
  const cases = [
    ['CommandOrControl+CommandOrControl+A', '⌘ ⌘ A'],
    ['CmdOrCtrl+CmdOrCtrl+A', '⌘ ⌘ A'],
    ['Command+Command+A', '⌘ A'],
    ['Cmd+Cmd+A', '⌘ A'],
    ['Control+Control+A', '⌃ A'],
    ['Ctrl+Ctrl+A', '⌃ A'],
    ['Alt+Alt+A', '⌥ A'],
    ['Option+Option+A', '⌥ A'],
    ['Shift+Shift+A', '⇧ A'],
    ['Super+Super+A', 'Super A'],
    ['Meta+Meta+A', 'Meta A'],
    ['Command+Cmd+A', '⌘ ⌘ A'],
    ['Control+Ctrl+F5', '⌃ ⌃ F5'],
    ['Option+Alt+A', '⌥ ⌥ A'],
    ['CommandOrControl+Cmd+A', '⌘ ⌘ A'],
    ['Super+Meta+A', 'Super Meta A'],
    ['shift+SHIFT+A', '⇧ A'],
    ['option+space', '⌥ Space'],
    ['cOmMaNd+ShIfT+a', '⌘ ⇧ a'],
    ['escape', 'Esc'],
    ['Command+Control+Option+Shift+A', '⌘ ⌃ ⌥ ⇧ A'],
    ['Option+Shift+F12', '⌥ ⇧ F12'],
    ['Command+Enter', '⌘ Enter'],
    ['Option+Tab', '⌥ Tab'],
    ['A', 'A'],
    ['Escape', 'Esc'],
    ['Space', 'Space'],
    ['Option+Shift', '⌥ ⇧'],
    ['Command', '⌘'],
    ['', ''],
    [' ', ''],
    ['  Option + Space  ', '⌥ Space'],
    [' Shift+Shift+A', '⇧ A']
  ] as const

  for (const [input, expected] of cases) {
    it(`formats ${JSON.stringify(input)}`, () => {
      assert.equal(formatAcceleratorLabel(input), expected)
    })
  }
})
