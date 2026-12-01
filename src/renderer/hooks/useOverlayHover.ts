import { useCallback, useEffect, useRef, useState } from 'react'

import type { OverlayInteractiveStatePayload } from '@common/ipcEvents'

const isInteractivePoint = (x: number, y: number, useTargetPillBounds = false): boolean => {
  const elements = document.elementsFromPoint(x, y)
  if (!useTargetPillBounds) {
    return elements.some((element) => element.closest('[data-overlay-interactive="true"]'))
  }

  const pill = document.querySelector<HTMLElement>('[data-overlay-pill]')
  const overNonPillSurface = elements.some((element) => {
    const surface = element.closest('[data-overlay-interactive="true"]')
    return surface !== null && surface !== pill
  })
  if (!pill) return overNonPillSurface

  // During an expand/collapse transition getBoundingClientRect() reports the
  // animated intermediate shell. Reconciliation needs the destination shell
  // or a pointer inside the old width can pin hover after the transition ends.
  const animatedBounds = pill.getBoundingClientRect()
  const targetWidth = Number.parseFloat(pill.style.width) || animatedBounds.width
  const targetHeight = Number.parseFloat(pill.style.height) || animatedBounds.height
  const centerX = animatedBounds.x + animatedBounds.width / 2
  const centerY = animatedBounds.y + animatedBounds.height / 2
  const overTargetPill =
    x >= centerX - targetWidth / 2 &&
    x <= centerX + targetWidth / 2 &&
    y >= centerY - targetHeight / 2 &&
    y <= centerY + targetHeight / 2

  return overNonPillSurface || overTargetPill
}

/** Mirrors whether the cursor is over drawn overlay pixels to main. */
export const useOverlayHover = (): {
  interactive: boolean
  reconcileInteractive: () => boolean
} => {
  const [interactive, setInteractive] = useState(false)
  const interactiveRef = useRef(false)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)

  const applyInteractive = useCallback((next: boolean): void => {
    if (interactiveRef.current === next) return
    interactiveRef.current = next
    setInteractive(next)
  }, [])

  const update = useCallback(
    (next: boolean): void => {
      if (interactiveRef.current === next) return
      applyInteractive(next)
      window.api.setOverlayV2Interactive(next)
    },
    [applyInteractive]
  )

  useEffect(
    () =>
      window.api.onOverlayV2InteractiveChanged(
        ({ interactive: next, pointer }: OverlayInteractiveStatePayload) => {
          if (pointer) {
            pointerRef.current = pointer
          } else if (!next) {
            pointerRef.current = null
          }
          applyInteractive(next)
        }
      ),
    [applyInteractive]
  )

  const reconcileInteractive = useCallback((): boolean => {
    const pointer = pointerRef.current
    const next = pointer ? isInteractivePoint(pointer.x, pointer.y, true) : false
    update(next)
    return next
  }, [update])

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent): void => {
      pointerRef.current = { x: event.clientX, y: event.clientY }
      update(isInteractivePoint(event.clientX, event.clientY))
    }
    const handleMouseLeave = (): void => {
      pointerRef.current = null
      update(false)
    }

    window.addEventListener('mousemove', handleMouseMove)
    document.documentElement.addEventListener('mouseleave', handleMouseLeave)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      document.documentElement.removeEventListener('mouseleave', handleMouseLeave)
      window.api.setOverlayV2Interactive(false)
    }
  }, [update])

  return { interactive, reconcileInteractive }
}
