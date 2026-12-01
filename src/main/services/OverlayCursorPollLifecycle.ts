export const OVERLAY_CURSOR_POLL_INTERVAL_MS = 33
export const OVERLAY_WATCHDOG_INTERVAL_MS = 1_000

export interface OverlayCursorPollTimerPort {
  setInterval(callback: () => void, milliseconds: number): ReturnType<typeof setInterval>
  clearInterval(timer: ReturnType<typeof setInterval>): void
}

const systemTimerPort: OverlayCursorPollTimerPort = {
  setInterval,
  clearInterval
}

/** Owns one visibility-scoped overlay timer so hidden windows do not wake the event loop. */
export class OverlayCursorPollLifecycle {
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly poll: () => void,
    private readonly timerPort: OverlayCursorPollTimerPort = systemTimerPort,
    private readonly intervalMilliseconds = OVERLAY_CURSOR_POLL_INTERVAL_MS
  ) {}

  public get isArmed(): boolean {
    return this.timer !== null
  }

  /** A hidden transparent window cannot receive useful pointer input. */
  public startWhenVisible(isVisible: boolean, pollImmediately = false): void {
    if (!isVisible || this.timer !== null) return
    if (pollImmediately) this.poll()
    this.timer = this.timerPort.setInterval(this.poll, this.intervalMilliseconds)
  }

  public stop(): void {
    if (this.timer === null) return
    this.timerPort.clearInterval(this.timer)
    this.timer = null
  }

  public dispose(): void {
    this.stop()
  }
}
