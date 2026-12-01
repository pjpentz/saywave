import {
  clampPillCenterForAllLayouts,
  getDefaultPillCenter,
  getPillCenterForWorkAreaAnchor,
  getWorkAreaAnchor,
  pointIsInsideRect,
  type OverlayPoint,
  type OverlayRect
} from '@common/overlayGeometry'
import {
  isOverlayCenterPosition,
  isOverlayWorkAreaAnchor,
  type OverlayWorkAreaAnchor
} from '@common/types/windowManager'

export interface OverlayPlacementDisplay {
  id: number
  workArea: OverlayRect
}

export interface OverlayPlacementScreenPort<TDisplay extends OverlayPlacementDisplay> {
  getAllDisplays(): TDisplay[]
  getCursorScreenPoint(): OverlayPoint
  getDisplayMatching(bounds: OverlayRect): TDisplay
  getDisplayNearestPoint(point: OverlayPoint): TDisplay
}

export interface OverlayAnchorStorePort {
  readAnchor(): unknown
  readLegacyPosition(): unknown
  writeAnchor(anchor: OverlayWorkAreaAnchor): void
  clearAnchor(): void
  clearLegacyPosition(): void
}

export interface OverlayShowPlacement<TDisplay extends OverlayPlacementDisplay> {
  display: TDisplay
  center: OverlayPoint
}

export interface ResolvedOverlayAnchor {
  anchor: OverlayWorkAreaAnchor | null
  convertedLegacy: boolean
}

export const resolveStoredOverlayAnchor = (
  savedAnchor: unknown,
  legacyPosition: unknown,
  displays: readonly OverlayPlacementDisplay[]
): ResolvedOverlayAnchor => {
  if (isOverlayWorkAreaAnchor(savedAnchor)) {
    return { anchor: savedAnchor, convertedLegacy: false }
  }
  if (!isOverlayCenterPosition(legacyPosition)) {
    return { anchor: null, convertedLegacy: false }
  }
  const display = displays.find((candidate) => candidate.id === legacyPosition.displayId)
  const center = { x: legacyPosition.centerX, y: legacyPosition.centerY }
  if (!display || !pointIsInsideRect(center, display.workArea)) {
    return { anchor: null, convertedLegacy: false }
  }
  return {
    anchor: getWorkAreaAnchor(center, display.workArea),
    convertedLegacy: true
  }
}

/** Resolve placement synchronously; native lookup failure always falls back to the cursor. */
export const resolveOverlayTargetDisplay = <TDisplay extends OverlayPlacementDisplay>(
  screenPort: OverlayPlacementScreenPort<TDisplay>,
  focusedWindowBoundsProvider: (() => OverlayRect | null) | null
): TDisplay => {
  let focusedWindowBounds: OverlayRect | null = null
  try {
    focusedWindowBounds = focusedWindowBoundsProvider?.() ?? null
  } catch {
    focusedWindowBounds = null
  }

  if (focusedWindowBounds) {
    try {
      return screenPort.getDisplayMatching(focusedWindowBounds)
    } catch {
      // Cursor placement remains available if Electron rejects native bounds.
    }
  }
  return screenPort.getDisplayNearestPoint(screenPort.getCursorScreenPoint())
}

export const getOverlayCenterForDisplay = (
  display: OverlayPlacementDisplay,
  anchor: OverlayWorkAreaAnchor | null
): OverlayPoint =>
  clampPillCenterForAllLayouts(
    anchor
      ? getPillCenterForWorkAreaAnchor(anchor, display.workArea)
      : getDefaultPillCenter(display.workArea),
    display.workArea
  )

/** Owns the persisted anchor lifecycle while WindowManager owns actual window movement. */
export class OverlayPlacementState<TDisplay extends OverlayPlacementDisplay> {
  private anchor: OverlayWorkAreaAnchor | null | undefined

  public constructor(private readonly store: OverlayAnchorStorePort) {}

  public getCenterForDisplay(display: TDisplay, displays: readonly TDisplay[]): OverlayPoint {
    return getOverlayCenterForDisplay(display, this.getAnchor(displays))
  }

  public resolveShowPlacement(
    screenPort: OverlayPlacementScreenPort<TDisplay>,
    focusedWindowBoundsProvider: (() => OverlayRect | null) | null
  ): OverlayShowPlacement<TDisplay> {
    const display = resolveOverlayTargetDisplay(screenPort, focusedWindowBoundsProvider)
    return {
      display,
      center: this.getCenterForDisplay(display, screenPort.getAllDisplays())
    }
  }

  public rememberUserCenter(center: OverlayPoint, workArea: OverlayRect): void {
    const anchor = getWorkAreaAnchor(center, workArea)
    this.anchor = anchor
    this.store.writeAnchor(anchor)
    this.store.clearLegacyPosition()
  }

  private getAnchor(displays: readonly TDisplay[]): OverlayWorkAreaAnchor | null {
    if (this.anchor !== undefined) return this.anchor
    const resolved = resolveStoredOverlayAnchor(
      this.store.readAnchor(),
      this.store.readLegacyPosition(),
      displays
    )
    this.anchor = resolved.anchor
    if (resolved.anchor) {
      if (resolved.convertedLegacy) this.store.writeAnchor(resolved.anchor)
      this.store.clearLegacyPosition()
      return resolved.anchor
    }
    this.store.clearAnchor()
    this.store.clearLegacyPosition()
    return null
  }
}
