import { PRODUCT_NAME } from '../../common/product'

export const STARTUP_FAILURE_TITLE = `${PRODUCT_NAME} couldn't start`
export const STARTUP_FAILURE_MESSAGE =
  `An unexpected problem stopped ${PRODUCT_NAME} from opening. ` +
  'Quit and reopen the app. If the problem continues, reinstall it.'

export interface StartupFailurePort {
  showErrorBox(title: string, message: string): void
  exit(code: number): void
}

/** Reports a pre-UI startup failure without allowing reporting failures to escape. */
export class StartupFailureReporter {
  public constructor(private readonly port: StartupFailurePort) {}

  public report(): void {
    try {
      this.port.showErrorBox(STARTUP_FAILURE_TITLE, STARTUP_FAILURE_MESSAGE)
    } catch {
      // Startup still has to terminate when the native dialog is unavailable.
    } finally {
      try {
        this.port.exit(1)
      } catch {
        // A broken shutdown port must not create an unhandled rejection in this last-resort path.
      }
    }
  }
}
