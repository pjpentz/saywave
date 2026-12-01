const hotkeyModifierNames = new Set([
  'cmd',
  'command',
  'control',
  'ctrl',
  'alt',
  'option',
  'shift',
  'super',
  'meta'
])

/**
 * Electron treats repeated modifiers as one modifier. Normalize them before
 * validation, comparison, or registration so a persisted alias cannot bypass
 * a reserved-shortcut guard.
 */
export const normalizeHotkeyAccelerator = (value: string): string => {
  const seenModifiers = new Set<string>()
  return value
    .trim()
    .split('+')
    .filter((part) => {
      const normalized = part.toLowerCase()
      if (!hotkeyModifierNames.has(normalized)) return true
      if (seenModifiers.has(normalized)) return false
      seenModifiers.add(normalized)
      return true
    })
    .join('+')
}

/** Narrow syntax check; Electron remains the authority for actual registration conflicts. */
export const isValidHotkeyAccelerator = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^(?:(?:Cmd|Command|Control|Ctrl|Alt|Option|Shift|Super|Meta)\+)*(?:[A-Za-z0-9]|F(?:[1-9]|1[0-2])|Space|Escape|Tab|Enter)$/.test(
    normalizeHotkeyAccelerator(value)
  )
