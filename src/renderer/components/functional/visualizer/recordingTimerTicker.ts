export interface RecordingTimerPort {
  now(): number
  setInterval(callback: () => void, milliseconds: number): unknown
  clearInterval(timer: unknown): void
}

export interface StartRecordingTimerOptions {
  frozen: boolean
  startedAt: number
  onSeconds(seconds: number): void
  port: RecordingTimerPort
}

/** Arms one recording clock, or preserves the caller's current value when frozen. */
export const startRecordingTimer = ({
  frozen,
  startedAt,
  onSeconds,
  port
}: StartRecordingTimerOptions): (() => void) => {
  if (frozen) return () => undefined

  onSeconds(0)
  const tick = (): void => onSeconds(Math.max(0, Math.floor((port.now() - startedAt) / 1000)))
  tick()
  const timer = port.setInterval(tick, 500)
  return () => port.clearInterval(timer)
}
