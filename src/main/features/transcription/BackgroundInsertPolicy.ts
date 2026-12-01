import type { BackgroundInsertResult } from './TargetedExternalInsertAdapter'

/** What macOS Accessibility reported about the control focused at Stop & Insert. */
export interface FocusedControlFacts {
  role: string | null
  subrole: string | null
  valueReadable: boolean
  selectionReadable: boolean
  selectedTextSettable: boolean
  /** Roles from the control's parent upward. */
  ancestorRoles: string[]
  /** True only when the parent walk ended at the application element. */
  reachedApplication: boolean
}

const NATIVE_TEXT_ROLES = new Set(['AXTextField', 'AXTextArea', 'AXComboBox'])
const MAX_ANCESTOR_ROLES = 64

/**
 * Background writes are limited to standard native text controls whose full ancestry is known.
 * Browser and Electron content (Chrome, Slack, Claude, ChatGPT on the web) sits inside an AXWebArea,
 * where a write can update the screen without updating the page, so the text may vanish or never
 * send. Unknown ancestry is treated the same way, as are password fields.
 */
export const isEligibleForBackgroundInsert = (facts: FocusedControlFacts): boolean =>
  facts.role !== null &&
  NATIVE_TEXT_ROLES.has(facts.role) &&
  facts.subrole !== 'AXSecureTextField' &&
  facts.valueReadable &&
  facts.selectionReadable &&
  facts.selectedTextSettable &&
  facts.reachedApplication &&
  !facts.ancestorRoles.includes('AXWebArea')

export interface BackgroundWriteObservation {
  before: string
  /** Null when the value could not be read back. */
  after: string | null
  /** UTF-16 offsets, as both Accessibility and JavaScript strings use. */
  selectionLocation: number
  selectionLength: number
}

/**
 * Only the exact expected replacement counts as inserted. An unchanged value means nothing was
 * written; any other change is uncertain, and the caller copies rather than risk a second paste.
 */
export const classifyBackgroundWrite = (
  observation: BackgroundWriteObservation,
  text: string
): BackgroundInsertResult => {
  const { before, after, selectionLocation, selectionLength } = observation
  if (
    !Number.isInteger(selectionLocation) ||
    !Number.isInteger(selectionLength) ||
    selectionLocation < 0 ||
    selectionLength < 0 ||
    selectionLocation + selectionLength > before.length
  ) {
    return 'uncertain'
  }
  if (after === null) return 'uncertain'
  const expected =
    before.slice(0, selectionLocation) + text + before.slice(selectionLocation + selectionLength)
  if (after === expected) return 'inserted'
  if (after === before) return 'unchanged'
  return 'uncertain'
}

export const parseFocusedControlFacts = (value: unknown): FocusedControlFacts | null => {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as Record<string, unknown>
  const ancestorRoles = candidate.ancestorRoles
  if (
    !Array.isArray(ancestorRoles) ||
    ancestorRoles.length > MAX_ANCESTOR_ROLES ||
    !ancestorRoles.every((role) => typeof role === 'string')
  ) {
    return null
  }
  const optionalString = (field: unknown): string | null =>
    typeof field === 'string' ? field : null
  return {
    role: optionalString(candidate.role),
    subrole: optionalString(candidate.subrole),
    valueReadable: candidate.valueReadable === true,
    selectionReadable: candidate.selectionReadable === true,
    selectedTextSettable: candidate.selectedTextSettable === true,
    ancestorRoles: ancestorRoles as string[],
    reachedApplication: candidate.reachedApplication === true
  }
}

export const parseBackgroundWriteObservation = (
  value: unknown
): BackgroundWriteObservation | null => {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.before !== 'string' ||
    (candidate.after !== null && typeof candidate.after !== 'string') ||
    typeof candidate.selectionLocation !== 'number' ||
    typeof candidate.selectionLength !== 'number'
  ) {
    return null
  }
  return {
    before: candidate.before,
    after: candidate.after as string | null,
    selectionLocation: candidate.selectionLocation,
    selectionLength: candidate.selectionLength
  }
}
