import type { OverlayWorkAreaAnchor } from './types/windowManager'

export type OverlayLayout = 'expanded' | 'collapsed'

export const isOverlayRecordingLayout = (value: unknown): value is OverlayLayout =>
  value === 'expanded' || value === 'collapsed'

export interface OverlayRect {
  x: number
  y: number
  width: number
  height: number
}

export interface OverlayPoint {
  x: number
  y: number
}

export const PILL = {
  expanded: { width: 352, height: 48 },
  collapsed: { width: 64, height: 40 }
} as const

export const EXPANDED_PILL = {
  inset: 16,
  cancelX: 16,
  moreX: 42,
  dropdownX: 68,
  dropdownWidth: 156,
  /**
   * The visible tape band is the canvas minus its 10px internal padding
   * (162px wide, right-aligned to the mask). visualizerX 55 puts the band at
   * 55..217, leaving 15px on each side — to the cancel button's box (ends at
   * 40) and to the timer slot (starts at 232) — so the band sits centered
   * between the X and the time.
   */
  visualizerX: 55,
  visualizerWidth: 172,
  /** 40px fits a centered m:ss up to two-digit minutes at full scale. */
  timerX: 232,
  timerWidth: 40,
  reviewX: 280,
  insertX: 312,
  controlSize: 24
} as const

export const COLLAPSED_PILL = {
  visualizerX: 16,
  visualizerWidth: 32,
  visualizerTop: -4
} as const

export const VISUALIZER_CANVAS = { width: 182, height: 48 } as const

export const MENU = { maxWidth: 352, maxHeight: 380, gap: 8 } as const

/**
 * MenuPopover applies this height as a fixed pixel height on an `overflow-hidden`
 * panel, so a hard-coded number silently clips rows the moment the menu grows.
 * Deriving it from the shell metrics and per-layout row counts keeps the popover
 * in step with MoreOptionsMenu.
 */
export const MORE_MENU = {
  width: 236,
  rowHeight: 32,
  separatorHeight: 8,
  /** `p-2` on the menu wrapper contributes 8px above and 8px below the rows. */
  verticalPadding: 16,
  /** Expanded: Transform, History, Settings, ─, Appearance, Collapse display. */
  expanded: { rows: 5, separators: 1 },
  /**
   * Collapsed also carries the insert/stop/cancel actions the expanded pill
   * exposes as buttons: Insert, Stop, Cancel, ─, Transform, Appearance,
   * Expand display, ─, History, Settings.
   */
  collapsed: { rows: 8, separators: 2 }
} as const

export const getMoreMenuSize = (
  layout: OverlayLayout,
  transformsAvailable: boolean
): { width: number; height: number } => {
  const { rows, separators } = MORE_MENU[layout]
  // Mirrors MoreOptionsMenu: in expanded layout the Transform row yields to the
  // pill's transform chip once transforms are configured, so the panel is one
  // row shorter there; collapsed always carries the row.
  const effectiveRows = layout === 'expanded' && transformsAvailable ? rows - 1 : rows
  return {
    width: MORE_MENU.width,
    height:
      effectiveRows * MORE_MENU.rowHeight +
      separators * MORE_MENU.separatorHeight +
      MORE_MENU.verticalPadding
  }
}

export const getRefinementMenuSize = (promptCount: number): { width: number; height: number } => ({
  // A single flat list needs no more width than the More Options panel it opens from.
  width: MORE_MENU.width,
  // p-4 shell (32) + h-6 header (24) + gap-1 (4) + one 32px row per choice,
  // "No transform" included, capped just under MENU.maxHeight.
  height: Math.min(60 + (promptCount + 1) * 32, 376)
})

export const getAppearanceMenuSize = (): { width: number; height: number } => ({
  width: 352,
  // p-4 shell + two gap-3 rows + heading + controls + visualizer heading/grid
  // of two 80px card rows (32px preview canvases) with an 8px row gap.
  height: 324
})
/**
 * The recording-limit notice. Sized here, beside the other overlay metrics, so its
 * placement is derived from the same main-owned geometry the menus use and can be
 * checked against the work area rather than assumed to fit.
 */
export const LIMIT_NOTICE = { width: 236, height: 32 } as const

export const getLimitNoticeSize = (): { width: number; height: number } => ({
  width: LIMIT_NOTICE.width,
  height: LIMIT_NOTICE.height
})

export const MESSAGE_CARD = { width: 332, height: 116 } as const
export const SHADOW_PAD = 32

export const OVERLAY_WINDOW = {
  width: Math.max(PILL.expanded.width, MENU.maxWidth) + 2 * SHADOW_PAD,
  height: PILL.expanded.height + 2 * (MENU.maxHeight + MENU.gap + SHADOW_PAD)
} as const

export const MOTION = {
  fast: 120,
  base: 200,
  exit: 220,
  easing: 'cubic-bezier(0.2, 0, 0, 1)'
} as const

export const getPillBoundsInOverlay = (layout: OverlayLayout): OverlayRect => {
  const pill = PILL[layout]
  return {
    x: (OVERLAY_WINDOW.width - pill.width) / 2,
    y: (OVERLAY_WINDOW.height - pill.height) / 2,
    width: pill.width,
    height: pill.height
  }
}

export const getWindowPositionForPillCenter = (pillCenter: OverlayPoint): OverlayPoint => ({
  x: Math.round(pillCenter.x - OVERLAY_WINDOW.width / 2),
  y: Math.round(pillCenter.y - OVERLAY_WINDOW.height / 2)
})

export const getDefaultPillCenter = (workArea: OverlayRect): OverlayPoint => ({
  x: Math.round(workArea.x + workArea.width / 2),
  y: Math.round(workArea.y + workArea.height - 40 - PILL.expanded.height / 2)
})

export const getWorkAreaAnchor = (
  pillCenter: OverlayPoint,
  workArea: OverlayRect
): OverlayWorkAreaAnchor => ({
  xFraction: Math.min(1, Math.max(0, (pillCenter.x - workArea.x) / workArea.width)),
  yFraction: Math.min(1, Math.max(0, (pillCenter.y - workArea.y) / workArea.height))
})

export const getPillCenterForWorkAreaAnchor = (
  anchor: OverlayWorkAreaAnchor,
  workArea: OverlayRect
): OverlayPoint => ({
  x: Math.round(workArea.x + anchor.xFraction * workArea.width),
  y: Math.round(workArea.y + anchor.yFraction * workArea.height)
})

export const clampPillCenterToWorkArea = (
  pillCenter: OverlayPoint,
  workArea: OverlayRect,
  layout: OverlayLayout = 'expanded'
): OverlayPoint => {
  const pill = PILL[layout]
  const halfWidth = pill.width / 2
  const halfHeight = pill.height / 2
  return {
    x: Math.round(
      Math.min(
        workArea.x + workArea.width - halfWidth,
        Math.max(workArea.x + halfWidth, pillCenter.x)
      )
    ),
    y: Math.round(
      Math.min(
        workArea.y + workArea.height - halfHeight,
        Math.max(workArea.y + halfHeight, pillCenter.y)
      )
    )
  }
}

/**
 * Keeps the largest pill footprint on-screen so a visible layout change never
 * needs to move the pill or expose controls outside the work area.
 */
export const clampPillCenterForAllLayouts = (
  pillCenter: OverlayPoint,
  workArea: OverlayRect
): OverlayPoint => clampPillCenterToWorkArea(pillCenter, workArea, 'expanded')

export const pointIsInsideRect = (point: OverlayPoint, rect: OverlayRect): boolean =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.height

export const getRecordingTimerHorizontalScale = (totalSeconds: number): number => {
  const minutes = Math.floor(Math.max(0, totalSeconds) / 60)
  // The 40px slot fits two-digit minutes at full scale; only the (practically
  // unreachable) three-digit case still compresses to stay inside it.
  return minutes >= 100 ? 0.68 : 1
}

/**
 * The limit notice belongs above the pill, so this asks whether there is room above
 * rather than reusing the menus' prefer-below question. A pill dragged to the top of
 * the work area flips it below instead of drawing it off-screen.
 */
export const shouldPlaceLimitNoticeAbove = (
  pillBounds: OverlayRect,
  workArea: OverlayRect,
  noticeHeight: number,
  margin = SHADOW_PAD
): boolean => pillBounds.y - workArea.y >= noticeHeight + MENU.gap + margin

export const shouldOpenMenuAbove = (
  pillBounds: OverlayRect,
  workArea: OverlayRect,
  menuHeight: number,
  margin = SHADOW_PAD
): boolean => {
  const spaceBelow = workArea.y + workArea.height - (pillBounds.y + pillBounds.height)
  return spaceBelow < menuHeight + MENU.gap + margin
}
