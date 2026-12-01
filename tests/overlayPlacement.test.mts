import assert from 'node:assert/strict'
import test from 'node:test'

import { clampPillCenterForAllLayouts } from '../src/common/overlayGeometry.ts'
import {
  getOverlayCenterForDisplay,
  OverlayPlacementState,
  resolveOverlayTargetDisplay,
  resolveStoredOverlayAnchor,
  type OverlayAnchorStorePort,
  type OverlayPlacementDisplay,
  type OverlayPlacementScreenPort
} from '../src/main/services/OverlayPlacementState.ts'

const laptop: OverlayPlacementDisplay = {
  id: 1,
  workArea: { x: 0, y: 25, width: 1512, height: 957 }
}
const external: OverlayPlacementDisplay = {
  id: 2,
  workArea: { x: 1512, y: -400, width: 2560, height: 1440 }
}

const createScreen = (
  cursor: { x: number; y: number },
  events: string[]
): OverlayPlacementScreenPort<OverlayPlacementDisplay> => ({
  getAllDisplays: () => [laptop, external],
  getCursorScreenPoint() {
    events.push('cursor-point')
    return cursor
  },
  getDisplayMatching(bounds) {
    events.push('focused-match')
    return bounds.x >= external.workArea.x ? external : laptop
  },
  getDisplayNearestPoint(point) {
    events.push('cursor-display')
    return point.x >= external.workArea.x ? external : laptop
  }
})

const createAnchorStore = (
  initialAnchor: unknown = null
): {
  port: OverlayAnchorStorePort
  readonly anchor: unknown
  readonly writes: number
} => {
  let anchor: unknown = initialAnchor
  let legacyPosition: unknown = null
  let writes = 0
  return {
    port: {
      readAnchor: () => anchor,
      readLegacyPosition: () => legacyPosition,
      writeAnchor(value) {
        anchor = value
        writes += 1
      },
      clearAnchor() {
        anchor = null
      },
      clearLegacyPosition() {
        legacyPosition = null
      }
    },
    get anchor() {
      return anchor
    },
    get writes() {
      return writes
    }
  }
}

test('show placement synchronously chooses the focused window display at the saved anchor', () => {
  const events: string[] = []
  const screen = createScreen({ x: 100, y: 100 }, events)
  const display = resolveOverlayTargetDisplay(screen, () => {
    events.push('native-bounds')
    return { x: 1800, y: 100, width: 900, height: 700 }
  })

  assert.equal(display.id, external.id)
  assert.deepEqual(events, ['native-bounds', 'focused-match'])
  assert.deepEqual(getOverlayCenterForDisplay(display, { xFraction: 0.25, yFraction: 0.75 }), {
    x: 2152,
    y: 680
  })
})

test('native lookup failure immediately falls back to the cursor display', () => {
  for (const provider of [
    () => null,
    () => {
      throw new Error('native unavailable')
    }
  ]) {
    const events: string[] = []
    const display = resolveOverlayTargetDisplay(createScreen({ x: 2000, y: 10 }, events), provider)
    assert.equal(display.id, external.id)
    assert.deepEqual(events, ['cursor-point', 'cursor-display'])
  }
})

test('a saved anchor survives reconstruction and a valid legacy position converts once', () => {
  const stored = JSON.parse(JSON.stringify({ xFraction: 0.2, yFraction: 0.8 })) as unknown
  assert.deepEqual(resolveStoredOverlayAnchor(stored, null, [laptop, external]), {
    anchor: { xFraction: 0.2, yFraction: 0.8 },
    convertedLegacy: false
  })
  assert.deepEqual(
    resolveStoredOverlayAnchor(null, { centerX: 378, centerY: 743, displayId: 1 }, [
      laptop,
      external
    ]),
    {
      anchor: { xFraction: 0.25, yFraction: 0.7502612330198537 },
      convertedLegacy: true
    }
  )
  assert.deepEqual(
    resolveStoredOverlayAnchor(null, { centerX: 378, centerY: 743, displayId: 99 }, [
      laptop,
      external
    ]),
    { anchor: null, convertedLegacy: false }
  )
})

test('the real placement state holds still without a drag and restores a drag after restart', () => {
  const store = createAnchorStore()
  const screen = createScreen({ x: 100, y: 100 }, [])
  const focusedExternalWindow = (): { x: number; y: number; width: number; height: number } => ({
    x: 1800,
    y: 100,
    width: 900,
    height: 700
  })
  const firstRun = new OverlayPlacementState(store.port)

  const firstShow = firstRun.resolveShowPlacement(screen, focusedExternalWindow)
  const secondShow = firstRun.resolveShowPlacement(screen, focusedExternalWindow)
  assert.deepEqual(firstShow.center, { x: 2792, y: 976 })
  assert.deepEqual(secondShow.center, firstShow.center)
  assert.equal(store.writes, 0)

  firstRun.rememberUserCenter({ x: 2152, y: 680 }, external.workArea)
  assert.deepEqual(store.anchor, { xFraction: 0.25, yFraction: 0.75 })
  assert.equal(store.writes, 1)

  const restarted = new OverlayPlacementState(store.port)
  const laptopShow = restarted.resolveShowPlacement(screen, () => ({
    x: 100,
    y: 100,
    width: 900,
    height: 700
  }))
  assert.equal(laptopShow.display.id, laptop.id)
  assert.deepEqual(laptopShow.center, { x: 378, y: 743 })
  assert.equal(store.writes, 1)
})

test('a drag proposal reserves the expanded footprint in its captured work area', () => {
  assert.deepEqual(clampPillCenterForAllLayouts({ x: 2000, y: 500 }, laptop.workArea), {
    x: 1336,
    y: 500
  })
})

test('a stored collapsed-edge anchor is repaired for stationary expansion on the next show', () => {
  const screen = createScreen({ x: 100, y: 100 }, [])
  const restored = new OverlayPlacementState(createAnchorStore({ xFraction: 0, yFraction: 1 }).port)

  const placement = restored.resolveShowPlacement(screen, () => ({
    x: 100,
    y: 100,
    width: 900,
    height: 700
  }))

  assert.deepEqual(placement.center, { x: 176, y: 958 })
})
