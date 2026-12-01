export interface ExternalInsertRequest {
  sessionId: string
  text: string
  notBefore: number
  /**
   * Checked immediately before the paste keystroke, after every wait and asynchronous preparation.
   * Returning false withholds the paste so text never lands in an app it was not meant for.
   */
  canDispatch?: () => boolean
}

/** `withheld` means `canDispatch` refused the keystroke and nothing was pasted. */
export type ExternalInsertResult = 'inserted' | 'withheld'

export interface ExternalInsertAdapter {
  insert(request: ExternalInsertRequest): Promise<ExternalInsertResult | void>
  /** A newer dictation finished; text still waiting for an earlier one must not insert later. */
  supersedePending?(): void
}

export interface ExternalInsertClock {
  now(): number
  sleep(milliseconds: number): Promise<void>
  schedule(callback: () => void, milliseconds: number): void
}

export interface PasteKeyboard {
  /** Optional asynchronous setup, finished before the final dispatch check. */
  prepare?(): Promise<void>
  paste(modifier: 'command' | 'control'): void | Promise<void>
}

export interface TextKeyboard {
  typeText(text: string): void | Promise<void>
}

export interface ClipboardPort<TSnapshot> {
  /** Null means the clipboard was empty; a failed read throws. */
  capture(): TSnapshot | null
  writeText(text: string): void
  readText(): string
  restore(snapshot: TSnapshot): void
  /** Empties the clipboard, restoring a clipboard that was empty before the insert. */
  clear?(): void
}

const systemClock: ExternalInsertClock = {
  now: () => Date.now(),
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  schedule: (callback, milliseconds) => setTimeout(callback, milliseconds)
}

/** Production clipboard/paste behavior, isolated so deterministic tests can inject fakes. */
export class ClipboardExternalInsertAdapter<TSnapshot> implements ExternalInsertAdapter {
  private readonly clipboardPort: ClipboardPort<TSnapshot>
  private readonly keyboard: PasteKeyboard
  private readonly clock: ExternalInsertClock
  private readonly platform: string

  constructor(
    clipboardPort: ClipboardPort<TSnapshot>,
    keyboard: PasteKeyboard,
    clock: ExternalInsertClock = systemClock,
    platform = process.platform
  ) {
    this.clipboardPort = clipboardPort
    this.keyboard = keyboard
    this.clock = clock
    this.platform = platform
  }

  public async insert({
    text,
    notBefore,
    canDispatch
  }: ExternalInsertRequest): Promise<ExternalInsertResult> {
    let previousClipboard: TSnapshot | null = null
    let captured = false
    try {
      previousClipboard = this.clipboardPort.capture()
      captured = true
    } catch {
      console.warn('[Session] Clipboard capture failed (skipping restore)')
    }
    this.clipboardPort.writeText(text)
    await this.clock.sleep(Math.max(0, notBefore - this.clock.now()))
    await this.keyboard.prepare?.()
    if (canDispatch && !canDispatch()) {
      // Nothing was pasted, so the transcript must not linger: put back what was there, including
      // an empty clipboard, unless something newer has been copied since.
      if (previousClipboard) this.restoreIfUnchanged(previousClipboard, text)
      else if (captured) this.clearIfUnchanged(text)
      return 'withheld'
    }
    await this.keyboard.paste(this.platform === 'darwin' ? 'command' : 'control')
    if (!previousClipboard) return 'inserted'

    const snapshot = previousClipboard
    this.clock.schedule(() => this.restoreIfUnchanged(snapshot, text), 400)
    return 'inserted'
  }

  private clearIfUnchanged(text: string): void {
    try {
      if (this.clipboardPort.readText() === text) this.clipboardPort.clear?.()
    } catch {
      console.warn('[Session] Clipboard restore failed')
    }
  }

  private restoreIfUnchanged(snapshot: TSnapshot | null, text: string): void {
    if (!snapshot) return
    try {
      if (this.clipboardPort.readText() !== text) return
      this.clipboardPort.restore(snapshot)
    } catch {
      console.warn('[Session] Clipboard restore failed')
    }
  }
}

/**
 * Test-only external insertion. It never reads or writes the system clipboard;
 * the exact expected fixture result is typed into the currently focused disposable target.
 */
export class FixtureExternalInsertAdapter implements ExternalInsertAdapter {
  private readonly expectedText: string
  private readonly keyboard: TextKeyboard
  private readonly clock: Pick<ExternalInsertClock, 'now' | 'sleep'>

  constructor(
    expectedText: string,
    keyboard: TextKeyboard,
    clock: Pick<ExternalInsertClock, 'now' | 'sleep'> = systemClock
  ) {
    this.expectedText = expectedText
    this.keyboard = keyboard
    this.clock = clock
  }

  public async insert({ text, notBefore }: ExternalInsertRequest): Promise<ExternalInsertResult> {
    if (text !== this.expectedText) {
      throw new Error('Fixture insertion rejected an unexpected transcript')
    }
    await this.clock.sleep(Math.max(0, notBefore - this.clock.now()))
    await this.keyboard.typeText(this.expectedText)
    return 'inserted'
  }
}
