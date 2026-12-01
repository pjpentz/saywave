export interface HistoryAutosavePayload {
  text: string
  editorState: string
  formattedText: string
}

export interface HistoryAutosaveTarget {
  update(
    id: string,
    text: string,
    editorState: string,
    formattedText: string
  ): Promise<{ item: unknown; changed: boolean }>
  notifyChanged(): void
  notifyMissing(id: string): void
  notifyFailure(id: string, error: unknown): void
}

export interface HistoryAutosaveTimer {
  setTimeout(callback: () => void, milliseconds: number): ReturnType<typeof setTimeout>
  clearTimeout(timer: ReturnType<typeof setTimeout>): void
}

const systemTimer: HistoryAutosaveTimer = { setTimeout, clearTimeout }

/**
 * Coalesces rapid Review edits and serializes writes per item so an old async
 * update can never replace a newer one.
 */
export class HistoryAutosaveQueue {
  private readonly pending = new Map<string, HistoryAutosavePayload>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly writes = new Map<string, Promise<void>>()

  public constructor(
    private readonly target: HistoryAutosaveTarget,
    private readonly timer: HistoryAutosaveTimer = systemTimer,
    private readonly delayMilliseconds = 350
  ) {}

  public enqueue(id: string, payload: HistoryAutosavePayload, flush = false): void {
    this.pending.set(id, payload)
    const existing = this.timers.get(id)
    if (existing) this.timer.clearTimeout(existing)

    if (flush) {
      this.flush(id)
      return
    }
    this.timers.set(
      id,
      this.timer.setTimeout(() => {
        this.timers.delete(id)
        this.flush(id)
      }, this.delayMilliseconds)
    )
  }

  public dispose(): void {
    for (const id of this.pending.keys()) this.flush(id)
    for (const timer of this.timers.values()) this.timer.clearTimeout(timer)
    this.timers.clear()
  }

  private flush(id: string): void {
    const timer = this.timers.get(id)
    if (timer) {
      this.timer.clearTimeout(timer)
      this.timers.delete(id)
    }
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)

    const previous = this.writes.get(id) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const result = await this.target.update(
          id,
          pending.text,
          pending.editorState,
          pending.formattedText
        )
        if (!result.item) this.target.notifyMissing(id)
        else if (result.changed) this.target.notifyChanged()
      })
      .catch((error: unknown) => this.target.notifyFailure(id, error))
      .finally(() => {
        if (this.writes.get(id) === next) this.writes.delete(id)
      })
    this.writes.set(id, next)
  }
}
