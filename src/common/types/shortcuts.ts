export const SHORTCUT_ACTIONS = ['start', 'stop-insert', 'stop-review', 'cancel'] as const

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number]
export type ShortcutScope = 'global' | 'recording'
export type ShortcutRegistrationState =
  | 'registered'
  | 'inactive'
  | 'conflict'
  | 'invalid'
  | 'unavailable'

export interface ShortcutValues {
  start: string
  stopInsert: string
  stopReview: string
  cancel: string
}

export const DEFAULT_SHORTCUT_VALUES: Readonly<ShortcutValues> = {
  start: 'Option+Space',
  stopInsert: 'Option+Space',
  stopReview: 'Shift+Space',
  cancel: 'Escape'
}

export interface ShortcutBindingSnapshot {
  action: ShortcutAction
  accelerator: string
  displayLabel: string
  scope: ShortcutScope
  registration: ShortcutRegistrationState
}

/**
 * `capture-suspended` is a deliberate third phase rather than an idle snapshot
 * with `startUsable: false`. While a Settings capture box is focused the Start
 * binding really is unregistered, but nothing is wrong with it, and reusing
 * `idle` would make `isStartShortcutBlocked` raise a false
 * "taken by another app" alert across onboarding for the length of every edit.
 */
export interface ShortcutSnapshot {
  phase: 'idle' | 'session-live' | 'capture-suspended'
  bindings: readonly ShortcutBindingSnapshot[]
  startUsable: boolean
}

/** Start is blocked only while the idle global binding is expected to be armed. */
export const isStartShortcutBlocked = (snapshot: ShortcutSnapshot): boolean =>
  snapshot.phase === 'idle' && !snapshot.startUsable

export type ShortcutMutationErrorCode =
  | 'BARE_KEY'
  | 'SHIFT_ONLY'
  | 'RESERVED_RECORDING_SHORTCUT'
  | 'INVALID_ACCELERATOR'
  | 'SHORTCUT_CONFLICT'
  | 'REGISTRATION_CONFLICT'
  | 'REGISTRATION_UNAVAILABLE'
  | 'ACTIVE_RECORDING'
  | 'PERSISTENCE_FAILED'

export type ShortcutMutationResult =
  | { status: 'success'; snapshot: ShortcutSnapshot }
  | {
      status: 'error'
      code: ShortcutMutationErrorCode
      message: string
      snapshot: ShortcutSnapshot
    }

export const isShortcutAction = (value: unknown): value is ShortcutAction =>
  typeof value === 'string' && (SHORTCUT_ACTIONS as readonly string[]).includes(value)

/**
 * Capture suspension releases every global binding while the user is pressing
 * keys into a capture box, because Electron delivers a registered accelerator
 * regardless of focus and `preventDefault` cannot stop it. The token makes
 * resume idempotent: a stale resume from an earlier capture must not re-arm
 * Start underneath a live one.
 */
export type ShortcutSuspensionErrorCode = 'ACTIVE_RECORDING'

export type ShortcutSuspensionResult =
  | { status: 'suspended'; token: number; snapshot: ShortcutSnapshot }
  | {
      status: 'error'
      code: ShortcutSuspensionErrorCode
      message: string
      snapshot: ShortcutSnapshot
    }
