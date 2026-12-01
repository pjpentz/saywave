/** Legacy absolute overlay position, read once when upgrading an existing profile. */
export interface OverlayCenterPosition {
  centerX: number
  centerY: number
  displayId: number
}

/** User-chosen pill center normalized to the current display's work area. */
export interface OverlayWorkAreaAnchor {
  xFraction: number
  yFraction: number
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export const isOverlayCenterPosition = (value: unknown): value is OverlayCenterPosition => {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 3) return false
  const candidate = value as Partial<OverlayCenterPosition>
  return (
    isFiniteNumber(candidate.centerX) &&
    isFiniteNumber(candidate.centerY) &&
    isFiniteNumber(candidate.displayId)
  )
}

export const isOverlayWorkAreaAnchor = (value: unknown): value is OverlayWorkAreaAnchor => {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2) return false
  const candidate = value as Partial<OverlayWorkAreaAnchor>
  return (
    isFiniteNumber(candidate.xFraction) &&
    candidate.xFraction >= 0 &&
    candidate.xFraction <= 1 &&
    isFiniteNumber(candidate.yFraction) &&
    candidate.yFraction >= 0 &&
    candidate.yFraction <= 1
  )
}

/**
 * Defines the shape for storing the editor window's top-left position and display ID.
 */
export type EditorWindowPosition = {
  x: number
  y: number
  displayId: number
}
