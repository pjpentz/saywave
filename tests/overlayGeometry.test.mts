import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clampPillCenterForAllLayouts,
  clampPillCenterToWorkArea,
  COLLAPSED_PILL,
  getDefaultPillCenter,
  EXPANDED_PILL,
  getAppearanceMenuSize,
  getMoreMenuSize,
  getPillBoundsInOverlay,
  getPillCenterForWorkAreaAnchor,
  getRefinementMenuSize,
  getRecordingTimerHorizontalScale,
  getWorkAreaAnchor,
  getWindowPositionForPillCenter,
  MENU,
  PILL,
  OVERLAY_WINDOW,
  VISUALIZER_CANVAS,
  shouldOpenMenuAbove
} from '../src/common/overlayGeometry.ts'

test('fixed overlay geometry derives the exact specified window and centered pills', () => {
  assert.deepEqual(OVERLAY_WINDOW, { width: 416, height: 888 })
  assert.deepEqual(getPillBoundsInOverlay('expanded'), {
    x: 32,
    y: 420,
    width: 352,
    height: 48
  })
  assert.deepEqual(getPillBoundsInOverlay('collapsed'), {
    x: 176,
    y: 424,
    width: 64,
    height: 40
  })
})

test('default and restored positions include non-zero work-area origins', () => {
  const workArea = { x: -1920, y: 25, width: 1920, height: 1055 }
  const center = getDefaultPillCenter(workArea)
  assert.deepEqual(center, { x: -960, y: 1016 })
  assert.deepEqual(getWindowPositionForPillCenter(center), { x: -1168, y: 572 })
})

test('clamping constrains pill pixels rather than the transparent window', () => {
  const workArea = { x: 1000, y: -900, width: 1440, height: 900 }
  const center = clampPillCenterToWorkArea({ x: 3000, y: -1200 }, workArea)
  assert.deepEqual(center, { x: 2264, y: -876 })
  assert.deepEqual(getWindowPositionForPillCenter(center), { x: 2056, y: -1320 })
})

test('all-layout clamping reserves the expanded footprint for a stationary layout change', () => {
  const workArea = { x: 100, y: 25, width: 1440, height: 900 }

  assert.deepEqual(clampPillCenterForAllLayouts({ x: -500, y: -500 }, workArea), {
    x: 276,
    y: 49
  })
  assert.deepEqual(clampPillCenterForAllLayouts({ x: 2000, y: 2000 }, workArea), {
    x: 1364,
    y: 901
  })
})

test('work-area anchors round-trip and translate across display sizes and origins', () => {
  const laptop = { x: 0, y: 25, width: 1512, height: 957 }
  const external = { x: -2560, y: -1400, width: 2560, height: 1400 }
  const laptopCenter = { x: 378, y: 743 }
  const anchor = getWorkAreaAnchor(laptopCenter, laptop)

  assert.deepEqual(getPillCenterForWorkAreaAnchor(anchor, laptop), laptopCenter)
  assert.deepEqual(getPillCenterForWorkAreaAnchor(anchor, external), { x: -1920, y: -350 })
})

test('anchors and mapped pill centers clamp at work-area edges', () => {
  const firstDisplay = { x: 0, y: 0, width: 1440, height: 900 }
  const secondDisplay = { x: 1440, y: -200, width: 1920, height: 1200 }
  const edgeAnchor = getWorkAreaAnchor({ x: 4000, y: -500 }, firstDisplay)
  assert.deepEqual(edgeAnchor, { xFraction: 1, yFraction: 0 })

  const proposedAcrossDisplay = getPillCenterForWorkAreaAnchor(edgeAnchor, secondDisplay)
  assert.deepEqual(clampPillCenterToWorkArea(proposedAcrossDisplay, secondDisplay), {
    x: 3184,
    y: -176
  })
})

test('menu placement uses screen work-area space below the pill', () => {
  const workArea = { x: 0, y: 25, width: 1440, height: 875 }
  assert.equal(shouldOpenMenuAbove({ x: 554, y: 820, width: 332, height: 48 }, workArea, 256), true)
  assert.equal(
    shouldOpenMenuAbove({ x: 554, y: 100, width: 332, height: 48 }, workArea, 256),
    false
  )
})

test('menu sizes use fixed shells, 32px refinement growth, and the 376px cap', () => {
  // Heights are derived from the rendered rows so the popover cannot clip them:
  // expanded 5*32 + 1*8 + 16 = 184 (one row fewer once configured transforms move
  // the entry point onto the pill chip), collapsed 8*32 + 2*8 + 16 = 288.
  assert.deepEqual(getMoreMenuSize('expanded', false), { width: 236, height: 184 })
  assert.deepEqual(getMoreMenuSize('expanded', true), { width: 236, height: 152 })
  assert.deepEqual(getMoreMenuSize('collapsed', false), { width: 236, height: 288 })
  // Collapsed has no transform chip, so availability never changes its row count.
  assert.deepEqual(getMoreMenuSize('collapsed', true), { width: 236, height: 288 })
  assert.ok(getMoreMenuSize('collapsed', true).height <= MENU.maxHeight)
  assert.deepEqual(getAppearanceMenuSize(), { width: 352, height: 324 })
  // Flat list: p-4 shell + header + gap (60) + one 32px row per choice incl. "No transform",
  // sharing the More Options panel width now that the model column is gone.
  assert.deepEqual(getRefinementMenuSize(3), { width: 236, height: 188 })
  assert.equal(getRefinementMenuSize(4).height - getRefinementMenuSize(3).height, 32)
  assert.deepEqual(getRefinementMenuSize(9), { width: 236, height: 376 })
  assert.deepEqual(getRefinementMenuSize(20), { width: 236, height: 376 })
})

test('expanded controls fit the 352px pill without moving the right group', () => {
  assert.equal(
    EXPANDED_PILL.timerX +
      EXPANDED_PILL.timerWidth +
      8 +
      EXPANDED_PILL.controlSize +
      8 +
      EXPANDED_PILL.controlSize +
      EXPANDED_PILL.inset,
    PILL.expanded.width
  )
})

test('collapsed visualizer mask and fixed canvas share the pill center', () => {
  assert.equal(
    COLLAPSED_PILL.visualizerX + COLLAPSED_PILL.visualizerWidth / 2,
    PILL.collapsed.width / 2
  )
  assert.equal(
    COLLAPSED_PILL.visualizerTop + VISUALIZER_CANVAS.height / 2,
    PILL.collapsed.height / 2
  )
})

test('long recording timers compress within the fixed slot without changing pill geometry', () => {
  // The 40px slot renders two-digit minutes at full scale; only the
  // practically-unreachable three-digit case compresses.
  assert.equal(getRecordingTimerHorizontalScale(9 * 60 + 59), 1)
  assert.equal(getRecordingTimerHorizontalScale(13 * 60), 1)
  assert.equal(getRecordingTimerHorizontalScale(100 * 60), 0.68)
})
