import { ipcMain } from 'electron'

import { IpcChannels } from '../../../common/ipcEvents'
import { isReadinessIntent } from '../../../common/types/readiness'
import { requireTrustedRenderer, type IpcSenderAuthorizer } from '../../services/RendererSecurity'
import { ReadinessService } from './ReadinessService'
import { SetupFixtureDiagnostic } from './SetupFixtureDiagnostic'

/** Trusted renderer boundary for non-secret readiness and hotkey state. */
export class ReadinessIpcHandlers {
  public constructor(
    private readonly readinessService: ReadinessService,
    private readonly senderAuthorizer: IpcSenderAuthorizer,
    // This capability is injected only by the validated development E2E launch path.
    // Normal and packaged sessions must not register a fixture-audio IPC channel.
    private readonly fixtureDiagnostic?: SetupFixtureDiagnostic
  ) {}

  public register(): void {
    ipcMain.handle(IpcChannels.GET_READINESS, async (event, intent: unknown) => {
      requireTrustedRenderer(this.senderAuthorizer, event)
      // Treat malformed intent as Review so an untrusted payload can neither probe Accessibility
      // nor trigger a permission request.
      return await this.readinessService.getSnapshot(isReadinessIntent(intent) ? intent : 'review')
    })
    const fixtureDiagnostic = this.fixtureDiagnostic
    if (fixtureDiagnostic) {
      ipcMain.handle(IpcChannels.RUN_SETUP_FIXTURE_TEST, async (event) => {
        requireTrustedRenderer(this.senderAuthorizer, event)
        return await fixtureDiagnostic.run()
      })
    }
  }

  public dispose(): void {
    ipcMain.removeHandler(IpcChannels.GET_READINESS)
    if (this.fixtureDiagnostic) ipcMain.removeHandler(IpcChannels.RUN_SETUP_FIXTURE_TEST)
  }
}
