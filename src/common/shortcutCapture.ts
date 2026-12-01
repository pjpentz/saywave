import { normalizeHotkeyAccelerator } from './shortcutAccelerator'

/**
 * One keypress must produce one accelerator, wherever it is captured.
 *
 * Settings and onboarding each grew their own event-to-accelerator helper and
 * disagreed with each other and with the main process: one emitted
 * `CommandOrControl`/`Alt`, the other `Command`/`Option`, and both read
 * `event.key`. On macOS `event.key` is the *typed character*, so Option+A
 * arrives as `å` and Shift+1 as `!` — the app's own `Option+Space` default was
 * unreproducible from a real keypress. This module is the single capture path.
 */

/** The subset of `KeyboardEvent` capture needs, so callers can be tested without a DOM. */
export interface CapturedKeyboardEvent {
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

export type ShortcutCapture =
  | { status: 'complete'; accelerator: string }
  | { status: 'modifiers-only'; modifiers: string }
  | { status: 'unsupported' }

type ModifierFlag = 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'

/**
 * Frozen vocabulary and frozen order. `HotkeyService.validateShortcutSet`
 * compares lowercased accelerators without sorting modifiers, so
 * `Option+Shift+A` and `Shift+Option+A` would slip past its duplicate guard;
 * the reserved-combo check is likewise a literal `value === 'Shift+Space'`.
 * `Option` rather than `Alt` because `DEFAULT_SHORTCUT_VALUES.start` is
 * `Option+Space` and the resting value must round-trip unchanged. `Super` and
 * `Meta` pass main's syntax check but have no keycap glyph, so they are never
 * emitted; `CommandOrControl` fails that check outright.
 */
const MODIFIER_ORDER: readonly { token: string; flag: ModifierFlag }[] = [
  { token: 'Command', flag: 'metaKey' },
  // Control survives alongside Command: the previous Settings helper dropped it
  // when Meta was held, quietly turning ⌘⌃A into a ⌘A registration.
  { token: 'Control', flag: 'ctrlKey' },
  { token: 'Option', flag: 'altKey' },
  { token: 'Shift', flag: 'shiftKey' }
]

/** Pressing a modifier alone can never complete a chord. */
const MODIFIER_CODES: ReadonlySet<string> = new Set([
  'AltLeft',
  'AltRight',
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'ShiftLeft',
  'ShiftRight'
])

/**
 * Codes that main's accelerator syntax accepts, as a closed allowlist. An
 * unconstrained `event.code` would happily emit `Numpad1` or `IntlBackslash`
 * and earn the same opaque rejection this module exists to prevent. F13 and
 * above are excluded because main's regex stops at F12.
 */
const LETTER_CODE = /^Key([A-Z])$/
const DIGIT_CODE = /^Digit([0-9])$/
const FUNCTION_CODE = /^F(?:[1-9]|1[0-2])$/
const NAMED_CODES: ReadonlyMap<string, string> = new Map([
  ['Space', 'Space'],
  ['Escape', 'Escape'],
  ['Tab', 'Tab'],
  ['Enter', 'Enter'],
  ['NumpadEnter', 'Enter']
])

const resolveKey = (code: string): string | null => {
  const letter = LETTER_CODE.exec(code)
  if (letter) return letter[1]
  const digit = DIGIT_CODE.exec(code)
  if (digit) return digit[1]
  if (FUNCTION_CODE.test(code)) return code
  return NAMED_CODES.get(code) ?? null
}

const modifiersOf = (event: CapturedKeyboardEvent): string[] =>
  MODIFIER_ORDER.filter((modifier) => event[modifier.flag]).map((modifier) => modifier.token)

/**
 * A supported key with no modifiers still returns `complete` with a bare key.
 * Main is the authority on whether a bare key is legal — it accepts `Escape`
 * for cancel and rejects the rest as `BARE_KEY` — so capture does not
 * pre-judge it.
 */
export const captureShortcut = (event: CapturedKeyboardEvent): ShortcutCapture => {
  const modifiers = modifiersOf(event)
  if (MODIFIER_CODES.has(event.code)) {
    return { status: 'modifiers-only', modifiers: modifiers.join('+') }
  }
  const key = resolveKey(event.code)
  if (key === null) return { status: 'unsupported' }
  return { status: 'complete', accelerator: [...modifiers, key].join('+') }
}

/**
 * Keycap notation, e.g. `Option+Space` reads as `⌥ Space`. Modifiers are
 * glyphs, letters are uppercase, and named keys are Title case: `Esc` rather
 * than the ⎋ glyph, which few people recognize, and rather than the lowercase
 * `esc` printed on an Apple keycap, which would be the lone lowercase token
 * sitting beside `Space`, `Tab`, `Enter`, and an uppercase letter. Legacy
 * `CommandOrControl`/`CmdOrCtrl` spellings are still handled because they may
 * sit in an existing profile. Accepts a partial modifiers-only string so a
 * capture box can echo what is currently held.
 */
export const formatAcceleratorLabel = (accelerator: string): string =>
  normalizeHotkeyAccelerator(accelerator)
    .replace(/CommandOrControl|CmdOrCtrl|Command|Cmd/gi, '⌘')
    .replace(/Control|Ctrl/gi, '⌃')
    .replace(/Alt|Option/gi, '⌥')
    .replace(/Shift/gi, '⇧')
    .replace(/Escape|Esc/gi, 'Esc')
    .replace(/Space/gi, 'Space')
    .replace(/\+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
