import type { OverlayRect } from '../overlayGeometry'
import type { OverlayMenu } from './overlayUiState'
import { isBoundedIdentifier, isSaneOverlayRect } from '../rendererPayloadValidation'

export interface OverlayMenuStatePayload {
  sessionId: string
  menu: OverlayMenu
  /** Menu bounds in the fixed overlay renderer's local CSS-pixel coordinates. */
  bounds: OverlayRect | null
}

export interface OverlayMenuClosePayload {
  sessionId: string
}

export interface OverlaySessionActionPayload {
  sessionId: string
  action: 'insert' | 'review' | 'cancel'
}

/**
 * Views the overlay may ask the main window to show. The renderer names a
 * view, never a route, so it cannot steer the main window at will.
 */
export type OverlayAppView = 'history' | 'transforms' | 'settings'

export interface OverlayOpenAppViewPayload {
  sessionId: string
  view: OverlayAppView
}

export const resolveMirroredMenuBounds = (
  previousMenu: OverlayMenu,
  previousBounds: OverlayRect | null,
  payload: Pick<OverlayMenuStatePayload, 'menu' | 'bounds'>
): OverlayRect | null => {
  if (payload.menu === null) return null
  if (payload.bounds) return payload.bounds
  return payload.menu === previousMenu ? previousBounds : null
}

export const isOverlayMenuStatePayload = (value: unknown): value is OverlayMenuStatePayload => {
  if (typeof value !== 'object' || value === null) return false
  const payload = value as Partial<OverlayMenuStatePayload>
  return (
    isBoundedIdentifier(payload.sessionId) &&
    (payload.menu === null ||
      payload.menu === 'more' ||
      payload.menu === 'refinement' ||
      payload.menu === 'appearance') &&
    (payload.bounds === null || isSaneOverlayRect(payload.bounds))
  )
}

export const isOverlaySessionActionPayload = (
  value: unknown
): value is OverlaySessionActionPayload => {
  if (typeof value !== 'object' || value === null) return false
  const payload = value as Partial<OverlaySessionActionPayload>
  return (
    isBoundedIdentifier(payload.sessionId) &&
    (payload.action === 'insert' || payload.action === 'review' || payload.action === 'cancel')
  )
}

export const isOverlayOpenAppViewPayload = (value: unknown): value is OverlayOpenAppViewPayload => {
  if (typeof value !== 'object' || value === null) return false
  const payload = value as Partial<OverlayOpenAppViewPayload>
  return (
    isBoundedIdentifier(payload.sessionId) &&
    (payload.view === 'history' || payload.view === 'transforms' || payload.view === 'settings')
  )
}
