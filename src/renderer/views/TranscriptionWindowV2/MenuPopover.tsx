import { useEffect, useLayoutEffect, useRef, useState, type FC, type ReactNode } from 'react'

import {
  MENU,
  MOTION,
  PILL,
  getAppearanceMenuSize,
  getMoreMenuSize,
  getRefinementMenuSize,
  shouldOpenMenuAbove,
  type OverlayLayout,
  type OverlayRect
} from '@common/overlayGeometry'
import type { OverlayMenu } from '@common/types/overlayUiState'

interface MenuPopoverProps {
  menu: Exclude<OverlayMenu, null>
  layout: OverlayLayout
  children: ReactNode
  onClose: () => void
  onBoundsChange: (bounds: OverlayRect) => void
  promptCount: number
  transformsAvailable: boolean
}

const sizeForMenu = (
  menu: Exclude<OverlayMenu, null>,
  layout: OverlayLayout,
  promptCount: number,
  transformsAvailable: boolean
): { width: number; height: number } => {
  if (menu === 'more') return getMoreMenuSize(layout, transformsAvailable)
  return menu === 'refinement' ? getRefinementMenuSize(promptCount) : getAppearanceMenuSize()
}

const MenuPopover: FC<MenuPopoverProps> = ({
  menu,
  layout,
  children,
  onClose,
  onBoundsChange,
  promptCount,
  transformsAvailable
}) => {
  const panelRef = useRef<HTMLDivElement>(null)
  const lastReportedBoundsRef = useRef<string | null>(null)
  const [placement, setPlacement] = useState<'above' | 'below'>('above')
  const size = sizeForMenu(menu, layout, promptCount, transformsAvailable)
  const pillHalfHeight = PILL[layout].height / 2

  useEffect(() => {
    let disposed = false
    void window.api.getOverlayDisplayMetrics(layout).then((metrics) => {
      if (!disposed && metrics) {
        setPlacement(
          shouldOpenMenuAbove(metrics.pillBounds, metrics.workArea, size.height) ? 'above' : 'below'
        )
      }
    })
    return () => {
      disposed = true
    }
  }, [layout, size.height])

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null
      if (panelRef.current?.contains(target) || target?.closest('[data-overlay-menu-trigger]'))
        return
      onClose()
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [onClose])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const report = (): void => {
      const rect = panel.getBoundingClientRect()
      const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      const serialized = `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}`
      if (serialized === lastReportedBoundsRef.current) return
      lastReportedBoundsRef.current = serialized
      onBoundsChange(bounds)
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [menu, layout, placement, onBoundsChange])

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={`${menu} menu`}
      data-overlay-interactive="true"
      data-overlay-menu={menu}
      data-overlay-placement={placement}
      className="no-drag absolute left-1/2 z-40 -translate-x-1/2 overflow-hidden rounded-2xl bg-container-1"
      style={{
        width: size.width,
        height: size.height,
        top: placement === 'below' ? `calc(50% + ${pillHalfHeight}px + ${MENU.gap}px)` : undefined,
        bottom:
          placement === 'above' ? `calc(50% + ${pillHalfHeight}px + ${MENU.gap}px)` : undefined,
        filter: 'drop-shadow(0 12px 12px rgba(0,0,0,0.08))',
        transition: `width ${MOTION.base}ms ${MOTION.easing}, height ${MOTION.base}ms ${MOTION.easing}, top ${MOTION.base}ms ${MOTION.easing}, bottom ${MOTION.base}ms ${MOTION.easing}`
      }}
    >
      <div key={menu} className="overlay-menu-content h-full w-full">
        {children}
      </div>
    </div>
  )
}

export default MenuPopover
