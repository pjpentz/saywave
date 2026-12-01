import { app } from 'electron'
import { existsSync } from 'fs'
import { createRequire } from 'module'
import { join } from 'path'

import type { OverlayRect } from '@common/overlayGeometry'

interface OverlayNativeHelpersModule {
  getFrontmostApplicationWindowBounds(): unknown
  isPrimaryMouseButtonPressed(): boolean
  offsetWindowFrame(nativeHandle: Buffer, deltaX: number, deltaY: number): boolean
}

const requireFromMain = createRequire(import.meta.url)

/** Narrow bridge for native pointer state and unconstrained overlay movement. */
export class OverlayNativeHelperService {
  private helpers: OverlayNativeHelpersModule | null | undefined

  /** Pay the native/Core Graphics first-use cost before a user starts dictation. */
  public warmFocusedWindowLookup(): void {
    void this.getFrontmostApplicationWindowBounds()
  }

  public getFrontmostApplicationWindowBounds(): OverlayRect | null {
    if (process.platform !== 'darwin') return null
    try {
      const bounds = this.loadHelpers()?.getFrontmostApplicationWindowBounds()
      if (typeof bounds !== 'object' || bounds === null) return null
      const candidate = bounds as Partial<OverlayRect>
      if (
        !Number.isFinite(candidate.x) ||
        !Number.isFinite(candidate.y) ||
        !Number.isFinite(candidate.width) ||
        !Number.isFinite(candidate.height) ||
        (candidate.width ?? 0) <= 0 ||
        (candidate.height ?? 0) <= 0
      ) {
        return null
      }
      return {
        x: candidate.x!,
        y: candidate.y!,
        width: candidate.width!,
        height: candidate.height!
      }
    } catch {
      return null
    }
  }

  public isPrimaryMouseButtonPressed(): boolean {
    if (process.platform !== 'darwin') return false
    try {
      return this.loadHelpers()?.isPrimaryMouseButtonPressed() ?? false
    } catch {
      return false
    }
  }

  public offsetWindowFrame(nativeHandle: Buffer, deltaX: number, deltaY: number): boolean {
    if (process.platform !== 'darwin') return false
    try {
      return this.loadHelpers()?.offsetWindowFrame(nativeHandle, deltaX, deltaY) ?? false
    } catch {
      console.warn('[OverlayV2] Native off-screen positioning failed')
      return false
    }
  }

  private loadHelpers(): OverlayNativeHelpersModule | null {
    if (this.helpers !== undefined) return this.helpers
    const relativePath = join('resources', 'native', 'overlay-native-helpers.node')
    const candidates = [
      join(app.getAppPath(), relativePath),
      join(process.resourcesPath, 'app.asar.unpacked', relativePath),
      join(process.resourcesPath, relativePath)
    ]
    const modulePath = candidates.find((candidate) => existsSync(candidate))
    if (!modulePath) {
      console.warn('[OverlayV2] Native helper module was not found in packaged resource paths')
      this.helpers = null
      return null
    }
    this.helpers = requireFromMain(modulePath) as OverlayNativeHelpersModule
    return this.helpers
  }
}
