/**
 * Normal application logs intentionally contain only stable event codes. Debug logging is opt-in
 * and still uses the same redacted event shape: never pass user content, filesystem paths,
 * credentials, or upstream error text to this boundary.
 */
export interface SafeLoggerSink {
  log(message: string): void
  warn(message: string): void
  error(message: string): void
}

const isDebugEnabled = (): boolean => process.env.SAYWAVE_DEBUG_LOGS === '1'
const EVENT_CODE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export class SafeLogger {
  constructor(
    private readonly scope: string,
    private readonly sink: SafeLoggerSink = console
  ) {}

  info(event: string): void {
    if (isDebugEnabled()) this.sink.log(this.format(event))
  }

  warn(event: string): void {
    this.sink.warn(this.format(event))
  }
  error(event: string): void {
    this.sink.error(this.format(event))
  }

  private format(event: string): string {
    return `[${this.scope}] ${EVENT_CODE.test(event) ? event : 'redacted-event'}`
  }
}
