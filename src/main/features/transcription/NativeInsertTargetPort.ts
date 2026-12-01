import { app } from 'electron'
import { existsSync } from 'fs'
import { createRequire } from 'module'
import { join } from 'path'

import { SafeLogger } from '../../services/SafeLogger'
import {
  classifyBackgroundWrite,
  isEligibleForBackgroundInsert,
  parseBackgroundWriteObservation,
  parseFocusedControlFacts
} from './BackgroundInsertPolicy'
import type {
  BackgroundInsertResult,
  CapturedInsertTarget,
  InsertTargetPort
} from './TargetedExternalInsertAdapter'

interface InsertTargetHelpersModule {
  getFrontmostProcessId(): unknown
  captureFocusedTarget(): unknown
  prepareFocusReporting(): unknown
  getFocusedRole(processId: number): unknown
  isElementFocused(processId: number, elementId: number): unknown
  focusElement(elementId: number): unknown
  insertIntoElement(elementId: number, text: string): unknown
  releaseElement(elementId: number): void
  activateProcess(processId: number): unknown
}

const MAX_APP_NAME_LENGTH = 128

const requireFromMain = createRequire(import.meta.url)
// Opt-in (SAYWAVE_DEBUG_LOGS=1). Logs Accessibility role names only, never field contents.
const logger = new SafeLogger('InsertTarget')

/** Turns an Accessibility role such as AXTextArea into an event-code fragment (axtextarea). */
const roleCode = (role: string | null): string =>
  role === null ? 'unknown' : role.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'unknown'

const isProcessId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

/** macOS Accessibility and Launch Services bridge for Stop & Insert targeting. */
export class NativeInsertTargetPort implements InsertTargetPort {
  private helpers: InsertTargetHelpersModule | null | undefined

  public captureFocusedTarget(): CapturedInsertTarget | null {
    const candidate = this.loadHelpers()?.captureFocusedTarget()
    if (typeof candidate !== 'object' || candidate === null) return null
    const { processId, appName, elementId, focus, lookup } = candidate as Record<string, unknown>
    const hasElement = typeof elementId === 'number' && Number.isInteger(elementId)
    if (!isProcessId(processId)) {
      if (hasElement) this.releaseElement(elementId)
      return null
    }
    const facts = parseFocusedControlFacts(focus)
    // Every focused control is kept so Saywave can tell whether the person clicked out of it; only
    // eligible native text controls may also take a background write.
    const writable = hasElement && facts !== null && isEligibleForBackgroundInsert(facts)
    const ancestry =
      facts === null
        ? 'unknown'
        : facts.ancestorRoles.includes('AXWebArea')
          ? 'web'
          : facts.reachedApplication
            ? 'native'
            : 'incomplete'
    logger.info(
      `captured-${hasElement ? roleCode(facts?.role ?? null) : 'no-control'}-${ancestry}-${writable ? 'writable' : 'paste-only'}-lookup-${typeof lookup === 'string' ? lookup : 'unknown'}`
    )
    return {
      processId,
      appName:
        typeof appName === 'string' && appName.length > 0
          ? appName.slice(0, MAX_APP_NAME_LENGTH)
          : null,
      elementId: hasElement ? (elementId as number) : null,
      writable
    }
  }

  public prepareFocusReporting(): void {
    const status = this.loadHelpers()?.prepareFocusReporting()
    logger.info(`prepare-${typeof status === 'string' ? status : 'unavailable'}`)
  }

  public getFrontmostProcessId(): number | null {
    const processId = this.loadHelpers()?.getFrontmostProcessId()
    return isProcessId(processId) ? processId : null
  }

  public focusElement(_processId: number, elementId: number): boolean {
    const accepted = this.loadHelpers()?.focusElement(elementId) === true
    logger.info(`refocus-${accepted ? 'accepted' : 'refused'}`)
    return accepted
  }

  public isElementFocused(processId: number, elementId: number): boolean | null {
    const helpers = this.loadHelpers()
    const focused = helpers?.isElementFocused(processId, elementId)
    const result = typeof focused === 'boolean' ? focused : null
    // The extra role lookup is diagnostics only, so it runs only when debug logging is on.
    if (process.env.SAYWAVE_DEBUG_LOGS !== '1') return result
    const currentRole = helpers?.getFocusedRole(processId)
    logger.info(
      `focus-check-${result === null ? 'unknown' : result ? 'same' : 'elsewhere'}-now-${roleCode(typeof currentRole === 'string' ? currentRole : null)}`
    )
    return result
  }

  public insertIntoElement(elementId: number, text: string): BackgroundInsertResult {
    const raw = this.loadHelpers()?.insertIntoElement(elementId, text)
    // The helper returns null without writing when the control cannot be read.
    if (raw === null || raw === undefined) return 'unavailable'
    const observation = parseBackgroundWriteObservation(raw)
    // Something was attempted but the report is malformed: never paste on top of it.
    return observation ? classifyBackgroundWrite(observation, text) : 'uncertain'
  }

  public releaseElement(elementId: number): void {
    this.loadHelpers()?.releaseElement(elementId)
  }

  public activateProcess(processId: number): boolean {
    return this.loadHelpers()?.activateProcess(processId) === true
  }

  public isProcessRunning(processId: number): boolean {
    try {
      process.kill(processId, 0)
      return true
    } catch (error) {
      // EPERM means the process exists but belongs to another user.
      return (error as NodeJS.ErrnoException).code === 'EPERM'
    }
  }

  private loadHelpers(): InsertTargetHelpersModule | null {
    if (this.helpers !== undefined) return this.helpers
    this.helpers = null
    if (process.platform !== 'darwin') return null
    const relativePath = join('resources', 'native', 'insert-target-helpers.node')
    const modulePath = [
      join(app.getAppPath(), relativePath),
      join(process.resourcesPath, 'app.asar.unpacked', relativePath),
      join(process.resourcesPath, relativePath)
    ].find((candidate) => existsSync(candidate))
    if (!modulePath) {
      console.warn('[Session] Insert-target helper not found; Stop & Insert pastes in place')
      return null
    }
    try {
      this.helpers = requireFromMain(modulePath) as InsertTargetHelpersModule
    } catch {
      console.warn('[Session] Insert-target helper failed to load; Stop & Insert pastes in place')
    }
    return this.helpers
  }
}
