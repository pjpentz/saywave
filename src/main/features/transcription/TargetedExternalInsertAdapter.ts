import type { InsertNudgeState } from '@common/types/insertNudge'

import type {
  ExternalInsertAdapter,
  ExternalInsertRequest,
  ExternalInsertResult
} from './ExternalInsertAdapter'

/** The app and control that were focused at Stop & Insert. */
export interface CapturedInsertTarget {
  processId: number
  appName: string | null
  /** Opaque native handle for the focused control, used to tell whether it still has focus. */
  elementId: number | null
  /** True only for a standard native text control that accepts a verified background write. */
  writable: boolean
}

export type BackgroundInsertResult = 'inserted' | 'unchanged' | 'uncertain' | 'unavailable'

export interface InsertTargetPort {
  /** Asks the frontmost app to start reporting which control has focus. */
  prepareFocusReporting?(): void
  captureFocusedTarget(): CapturedInsertTarget | null
  getFrontmostProcessId(): number | null
  /** Asks the app to put its cursor back into the captured control. */
  focusElement?(processId: number, elementId: number): boolean
  /** Null when the app cannot say which control has focus. */
  isElementFocused(processId: number, elementId: number): boolean | null
  insertIntoElement(elementId: number, text: string): BackgroundInsertResult
  releaseElement(elementId: number): void
  activateProcess(processId: number): boolean
  isProcessRunning(processId: number): boolean
}

export interface InsertNudgePresenter {
  show(state: InsertNudgeState): void
  hide(): void
}

export interface ClipboardTextWriter {
  writeText(text: string): void
}

export interface TargetedInsertClock {
  now(): number
  sleep(milliseconds: number): Promise<void>
  /** Returns a function that cancels the callback. */
  schedule(callback: () => void, milliseconds: number): () => void
}

export const TARGETED_INSERT_TIMING = {
  returnPollMilliseconds: 200,
  /** How long a dictation waits for the person to return before it moves to the clipboard. */
  pendingTimeoutMilliseconds: 3 * 60_000,
  /** Lets the returning app restore its focused field before the paste lands. */
  returnSettleMilliseconds: 150,
  insertedNudgeMilliseconds: 2_000,
  copiedNudgeMilliseconds: 6_000
} as const

interface PendingInsert {
  sessionId: string
  text: string
  target: CapturedInsertTarget
  deadline: number
  cancelPoll: (() => void) | null
  /** Set by Insert: deliver now instead of waiting for the person to click back in. */
  insertRequested: boolean
  /** Insert already tried to put the cursor back into the original control. */
  refocusAttempted: boolean
  /** A delivery attempt is settling or pasting; nothing may start a second one. */
  delivering: boolean
  /** Set when the text was moved to the clipboard instead of being delivered. */
  copyPromised: boolean
}

const systemClock: TargetedInsertClock = {
  now: () => Date.now(),
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  schedule: (callback, milliseconds) => {
    const handle = setTimeout(callback, milliseconds)
    return () => clearTimeout(handle)
  }
}

/**
 * Delivers Stop & Insert text to the app that was focused when the person stopped dictating.
 *
 * - Still in that app (or the target is unknown): paste exactly as before.
 * - Moved to another app: write into the original control in the background when it is a
 *   standard native text control and the write can be verified; otherwise hold the text, show a
 *   nudge, and paste when the person returns. Never paste into an app the person did not dictate
 *   for, and never switch apps unless the person asks from the nudge.
 * - If the text cannot be delivered, it ends up on the clipboard rather than being lost.
 */
export class TargetedExternalInsertAdapter implements ExternalInsertAdapter {
  private readonly inner: ExternalInsertAdapter
  private readonly targetPort: InsertTargetPort
  private readonly nudge: InsertNudgePresenter
  private readonly clipboard: ClipboardTextWriter
  private readonly ownProcessId: number
  private readonly clock: TargetedInsertClock
  private captured: { sessionId: string; target: CapturedInsertTarget } | null = null
  private pending: PendingInsert | null = null
  private cancelNudgeTimer: (() => void) | null = null
  /** A return-paste in progress. A newer insert waits for it so the two never share the clipboard. */
  private delivery: Promise<void> | null = null

  constructor(
    inner: ExternalInsertAdapter,
    targetPort: InsertTargetPort,
    nudge: InsertNudgePresenter,
    clipboard: ClipboardTextWriter,
    ownProcessId: number = process.pid,
    clock: TargetedInsertClock = systemClock
  ) {
    this.inner = inner
    this.targetPort = targetPort
    this.nudge = nudge
    this.clipboard = clipboard
    this.ownProcessId = ownProcessId
    this.clock = clock
  }

  /** Called when recording starts, so focus reporting is ready by the time the person stops. */
  public prepareForCapture(): void {
    try {
      this.targetPort.prepareFocusReporting?.()
    } catch {
      // Without focus reporting, Stop & Insert falls back to the app-level behavior.
    }
  }

  /** Records the focused app and control at the moment Stop & Insert is pressed. */
  public captureTarget(sessionId: string): void {
    this.releaseCaptured()
    let target: CapturedInsertTarget | null = null
    try {
      target = this.targetPort.captureFocusedTarget()
    } catch {
      target = null
    }
    if (!target) return
    // Saywave's own windows (Review, Settings) keep today's insert rules.
    if (target.processId === this.ownProcessId) {
      this.releaseElement(target.elementId)
      return
    }
    this.captured = { sessionId, target }
  }

  public async insert(request: ExternalInsertRequest): Promise<ExternalInsertResult | void> {
    const target = this.takeCaptured(request.sessionId)
    // A newer dictation supersedes one still waiting; the older text moves to the clipboard so the
    // paste below restores it there afterwards instead of losing it.
    this.supersedePending()
    if (this.delivery) await this.delivery
    if (!target) return await this.inner.insert(request)

    let handedToPending = false
    try {
      await this.clock.sleep(Math.max(0, request.notBefore - this.clock.now()))
      const frontmost = this.frontmostProcessId()
      // An unreadable foreground app is not permission to paste: the target is known, so the final
      // check must still confirm it.
      if (
        (frontmost === null || frontmost === target.processId) &&
        this.focusState(target) !== 'elsewhere'
      ) {
        const result = await this.inner.insert({
          ...request,
          canDispatch: () => this.isAtTarget(target)
        })
        if (result !== 'withheld') return result
        // The person left during the final preparation; wait for them instead.
        this.startPending(request.sessionId, request.text, target)
        handedToPending = true
        return 'withheld'
      }

      // The person moved to another app, or clicked out of the text box within the same app.
      if (target.writable && target.elementId !== null) {
        const result = this.insertInBackground(target.elementId, request.text)
        if (result === 'inserted') {
          this.showTransient(
            { kind: 'inserted', appName: target.appName },
            TARGETED_INSERT_TIMING.insertedNudgeMilliseconds
          )
          return 'inserted'
        }
        if (result === 'uncertain') {
          // The field changed in an unexpected way. Pasting again could duplicate the text.
          this.copyToClipboard(request.text)
          return 'withheld'
        }
      }

      this.startPending(request.sessionId, request.text, target)
      handedToPending = true
      return 'withheld'
    } finally {
      if (!handedToPending) this.releaseElement(target.elementId)
    }
  }

  /** A newer dictation finished, wherever it went; text still waiting moves to the clipboard. */
  public supersedePending(): void {
    if (this.pending) this.copyPendingToClipboard()
  }

  /**
   * Pill action: insert into the original text box. If its app is already in front, Saywave puts the
   * cursor back into that box and pastes; otherwise it brings the app forward first. If the cursor
   * cannot be put back, the text goes to the clipboard rather than being pasted nowhere.
   */
  public insertNow(): void {
    const pending = this.pending
    if (!pending) return
    pending.insertRequested = true
    if (pending.delivering) return
    if (this.frontmostProcessId() === pending.target.processId) {
      pending.cancelPoll?.()
      pending.cancelPoll = null
      void this.pollPending(pending)
      return
    }
    let requested = false
    try {
      requested = this.targetPort.activateProcess(pending.target.processId)
    } catch {
      requested = false
    }
    if (!requested) this.copyPendingToClipboard()
  }

  /** Pill action: stop waiting and leave the text on the clipboard. */
  public copyInstead(): void {
    if (this.pending) this.copyPendingToClipboard()
  }

  /**
   * Pill action: close the pill and stop waiting without pasting or copying. The transcript stays
   * in History, where Copy last transcript can still reach it.
   */
  public dismiss(): void {
    const pending = this.pending
    if (!pending) return
    this.pending = null
    pending.cancelPoll?.()
    this.releaseElement(pending.target.elementId)
    this.cancelNudgeTimer?.()
    this.cancelNudgeTimer = null
    this.nudge.hide()
  }

  public dispose(): void {
    this.releaseCaptured()
    const pending = this.pending
    this.pending = null
    pending?.cancelPoll?.()
    if (pending) {
      pending.copyPromised = true
      this.releaseElement(pending.target.elementId)
      // Quitting while text waits still leaves it somewhere the person can paste it.
      this.writeClipboard(pending.text)
    }
    this.cancelNudgeTimer?.()
    this.cancelNudgeTimer = null
    this.nudge.hide()
  }

  private startPending(sessionId: string, text: string, target: CapturedInsertTarget): void {
    this.pending = {
      sessionId,
      text,
      target,
      deadline: this.clock.now() + TARGETED_INSERT_TIMING.pendingTimeoutMilliseconds,
      cancelPoll: null,
      insertRequested: false,
      refocusAttempted: false,
      delivering: false,
      copyPromised: false
    }
    this.cancelNudgeTimer?.()
    this.cancelNudgeTimer = null
    this.nudge.show({
      kind: 'waiting',
      appName: target.appName,
      returnTo: target.elementId === null ? 'app' : 'field'
    })
    this.schedulePoll()
  }

  private schedulePoll(): void {
    const pending = this.pending
    if (!pending) return
    pending.cancelPoll = this.clock.schedule(
      () => void this.pollPending(pending),
      TARGETED_INSERT_TIMING.returnPollMilliseconds
    )
  }

  private async pollPending(pending: PendingInsert): Promise<void> {
    if (this.pending !== pending || pending.delivering) return
    pending.cancelPoll = null
    const processId = pending.target.processId
    // Expiry wins over a return: text older than the limit only ever goes to the clipboard.
    if (this.isExpired(pending) || !this.isProcessRunning(processId)) {
      this.copyPendingToClipboard()
      return
    }
    if (this.isAtTarget(pending.target, this.requiresConfirmedFocus(pending))) {
      pending.delivering = true
      const delivery = this.deliverOnReturn(pending).finally(() => {
        pending.delivering = false
      })
      this.delivery = delivery
      await delivery
      if (this.delivery === delivery) this.delivery = null
      return
    }
    // Insert was chosen while the app is in front but its cursor is somewhere else, for example on
    // the page after clicking out. A paste there would land nowhere, so put the cursor back first.
    if (pending.insertRequested && this.frontmostProcessId() === processId) {
      if (!pending.refocusAttempted && pending.target.elementId !== null) {
        pending.refocusAttempted = true
        this.focusElement(pending.target)
        this.schedulePoll()
        return
      }
      this.copyPendingToClipboard()
      return
    }
    this.schedulePoll()
  }

  private async deliverOnReturn(pending: PendingInsert): Promise<void> {
    await this.clock.sleep(TARGETED_INSERT_TIMING.returnSettleMilliseconds)
    if (this.pending !== pending) return
    if (this.isExpired(pending)) {
      this.copyPendingToClipboard()
      return
    }
    // The person may have passed through the app or field on the way somewhere else.
    if (!this.isAtTarget(pending.target, this.requiresConfirmedFocus(pending))) {
      this.schedulePoll()
      return
    }
    // `pending` stays current while pasting so a supersede, copy, dismissal, or quit during the paste
    // copies the text and the final check below withholds the keystroke.
    let result: ExternalInsertResult | void
    try {
      result = await this.inner.insert({
        sessionId: pending.sessionId,
        text: pending.text,
        notBefore: this.clock.now(),
        // The focus lookup inside isAtTarget can take a moment, so the state checks run after it.
        canDispatch: () =>
          this.isAtTarget(pending.target, this.requiresConfirmedFocus(pending)) &&
          this.pending === pending &&
          !this.isExpired(pending)
      })
    } catch {
      console.warn('[Session] Deferred insert failed; text copied to clipboard')
      if (this.pending === pending) this.copyPendingToClipboard()
      return
    }
    if (this.pending !== pending) {
      // Copied, superseded, expired, or quitting while the paste prepared: the paste adapter just
      // put the person's earlier clipboard back, so restore the promised copy on top of it. A
      // dismissal promised no copy, so the earlier clipboard stays.
      if (result === 'withheld' && pending.copyPromised) this.writeClipboard(pending.text)
      return
    }
    if (result === 'withheld') {
      if (this.isExpired(pending)) this.copyPendingToClipboard()
      else this.schedulePoll()
      return
    }
    this.pending = null
    this.releaseElement(pending.target.elementId)
    this.showTransient(
      { kind: 'inserted', appName: pending.target.appName },
      TARGETED_INSERT_TIMING.insertedNudgeMilliseconds
    )
  }

  /**
   * The person is back where they dictated: the target app is in front and, when the app reports
   * focus, the original control has it. An app that cannot report focus is judged by app alone,
   * which is how Stop & Insert behaved before control tracking.
   */
  /**
   * Once Insert is chosen for a control the app reported, only a confirmed "the original control
   * has focus" may authorize the paste. Apps that never reported a control keep app-level behavior.
   */
  private requiresConfirmedFocus(pending: PendingInsert): boolean {
    return pending.insertRequested && pending.target.elementId !== null
  }

  private isAtTarget(target: CapturedInsertTarget, requireConfirmedFocus = false): boolean {
    if (this.frontmostProcessId() !== target.processId) return false
    const focus = this.focusState(target)
    // After Insert asked the app to put its cursor back, only a clear "yes" may authorize a paste;
    // an app that stops answering must not send the text onto the page.
    if (requireConfirmedFocus ? focus !== 'same' : focus === 'elsewhere') return false
    // The focus answer describes the target app only; confirm it is still in front afterwards.
    return this.frontmostProcessId() === target.processId
  }

  private focusElement(target: CapturedInsertTarget): void {
    if (target.elementId === null) return
    try {
      this.targetPort.focusElement?.(target.processId, target.elementId)
    } catch {
      // The next check finds the cursor still elsewhere and falls back to the clipboard.
    }
  }

  private focusState(target: CapturedInsertTarget): 'same' | 'elsewhere' | 'unknown' {
    if (target.elementId === null) return 'unknown'
    let focused: boolean | null = null
    try {
      focused = this.targetPort.isElementFocused(target.processId, target.elementId)
    } catch {
      focused = null
    }
    return focused === null ? 'unknown' : focused ? 'same' : 'elsewhere'
  }

  private isExpired(pending: PendingInsert): boolean {
    return this.clock.now() >= pending.deadline
  }

  private copyPendingToClipboard(): void {
    const pending = this.pending
    if (!pending) return
    this.pending = null
    pending.copyPromised = true
    pending.cancelPoll?.()
    this.releaseElement(pending.target.elementId)
    this.copyToClipboard(pending.text)
  }

  private copyToClipboard(text: string): void {
    this.writeClipboard(text)
    this.showTransient({ kind: 'copied' }, TARGETED_INSERT_TIMING.copiedNudgeMilliseconds)
  }

  private writeClipboard(text: string): void {
    try {
      this.clipboard.writeText(text)
    } catch {
      console.warn('[Session] Clipboard fallback write failed')
    }
  }

  private showTransient(state: InsertNudgeState, milliseconds: number): void {
    this.cancelNudgeTimer?.()
    this.nudge.show(state)
    this.cancelNudgeTimer = this.clock.schedule(() => {
      this.cancelNudgeTimer = null
      // A waiting nudge that replaced this one owns the window now.
      if (!this.pending) this.nudge.hide()
    }, milliseconds)
  }

  private takeCaptured(sessionId: string): CapturedInsertTarget | null {
    const captured = this.captured
    if (!captured) return null
    this.captured = null
    if (captured.sessionId === sessionId) return captured.target
    this.releaseElement(captured.target.elementId)
    return null
  }

  private releaseCaptured(): void {
    const captured = this.captured
    this.captured = null
    if (captured) this.releaseElement(captured.target.elementId)
  }

  private insertInBackground(elementId: number, text: string): BackgroundInsertResult {
    try {
      return this.targetPort.insertIntoElement(elementId, text)
    } catch {
      return 'unavailable'
    }
  }

  private frontmostProcessId(): number | null {
    try {
      return this.targetPort.getFrontmostProcessId()
    } catch {
      return null
    }
  }

  private isProcessRunning(processId: number): boolean {
    try {
      return this.targetPort.isProcessRunning(processId)
    } catch {
      return false
    }
  }

  private releaseElement(elementId: number | null): void {
    if (elementId === null) return
    try {
      this.targetPort.releaseElement(elementId)
    } catch {
      // The native handle is bounded and evicted on the next capture.
    }
  }
}
