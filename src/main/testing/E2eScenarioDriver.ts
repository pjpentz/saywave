import type { TranscriptionSessionPhase } from '../../common/types/transcriptionSession'
import type { TranscriptionSessionService } from '../features/transcription/TranscriptionSessionService'
import type { HotkeyService } from '../services/HotkeyService'
import type { OverlayController } from '../services/overlay/OverlayController'
import type { E2eArtifactPhase, E2eArtifactSink } from './E2eArtifactSink'
import type { E2eFixtureLaunchConfig } from './E2eFixtureLaunchConfig'

const RECORDING_TIMEOUT_MS = 12_000
const COMPLETION_TIMEOUT_MS = 20_000
const CANCEL_GRACE_MS = 750
const FIXTURE_CAPTURE_SETTLE_MS = 200
const COMPUTER_USE_FOCUS_SETTLE_MS = 5_000

export interface E2eScenarioDependencies {
  hotkeyService: Pick<HotkeyService, 'requestStart'>
  overlayController: Pick<OverlayController, 'requestStop' | 'requestCancel'>
  sessionService: Pick<TranscriptionSessionService, 'getPhase'>
  artifactSink: Pick<E2eArtifactSink, 'phaseCount' | 'record'>
  openHistory?(): void
  exit(code: number): void
  sleep(milliseconds: number): Promise<void>
}

/**
 * Main-only driver for the unattended fixture-audio suite. It sends normal session
 * commands; the capture service replays the verified fixture through its fake port.
 */
export class E2eScenarioDriver {
  private readonly config: E2eFixtureLaunchConfig
  private readonly dependencies: E2eScenarioDependencies

  constructor(config: E2eFixtureLaunchConfig, dependencies: E2eScenarioDependencies) {
    this.config = config
    this.dependencies = dependencies
  }

  public start(): void {
    if (
      this.config.scenario === 'manual' ||
      this.config.scenario === 'computer-review' ||
      this.config.scenario === 'computer-insert'
    ) {
      void this.startComputerUseScenario()
      return
    }
    void this.run().then(
      () => this.dependencies.exit(0),
      () => {
        this.dependencies.artifactSink.record({
          phase: 'scenario-failed',
          errorCode: 'processing-failed'
        })
        this.dependencies.exit(1)
      }
    )
  }

  public async run(): Promise<void> {
    switch (this.config.scenario) {
      case 'manual':
        await this.startUntilRecording()
        return
      case 'computer-review':
        await this.runReview(COMPUTER_USE_FOCUS_SETTLE_MS)
        this.dependencies.openHistory?.()
        return
      case 'computer-insert':
        await this.runInsert()
        return
      case 'known-review':
      case 'deterministic-review':
      case 'restart':
        await this.runReview()
        break
      case 'cancel':
        await this.runCancel()
        break
      case 'silence-recovery':
      case 'too-short-recovery':
        await this.runRecovery()
        break
      case 'two-consecutive':
        await this.runReview()
        await this.runReview()
        break
    }
    this.dependencies.artifactSink.record({ phase: 'scenario-complete' })
  }

  private async runReview(additionalSettleMilliseconds = 0): Promise<void> {
    const expectedCleanupCount = this.dependencies.artifactSink.phaseCount('cleanup-complete') + 1
    await this.startUntilRecording()
    await this.dependencies.sleep(
      this.config.durationMilliseconds + FIXTURE_CAPTURE_SETTLE_MS + additionalSettleMilliseconds
    )
    this.dependencies.overlayController.requestStop('review')
    await this.waitForPhase('idle', COMPLETION_TIMEOUT_MS)
    await this.waitForArtifactCount('cleanup-complete', expectedCleanupCount, COMPLETION_TIMEOUT_MS)
  }

  private async runCancel(): Promise<void> {
    await this.startUntilRecording()
    this.dependencies.overlayController.requestCancel()
    await this.waitForPhase('idle', RECORDING_TIMEOUT_MS)
    await this.dependencies.sleep(CANCEL_GRACE_MS)
  }

  private async runInsert(): Promise<void> {
    const expectedCleanupCount = this.dependencies.artifactSink.phaseCount('cleanup-complete') + 1
    await this.startUntilRecording()
    await this.dependencies.sleep(
      this.config.durationMilliseconds + FIXTURE_CAPTURE_SETTLE_MS + COMPUTER_USE_FOCUS_SETTLE_MS
    )
    this.dependencies.overlayController.requestStop('insert')
    await this.waitForPhase('idle', COMPLETION_TIMEOUT_MS)
    await this.waitForArtifactCount('cleanup-complete', expectedCleanupCount, COMPLETION_TIMEOUT_MS)
  }

  private async runRecovery(): Promise<void> {
    await this.startUntilRecording()
    // Let the whole fixture reach the capture service before stopping, so the
    // short fixture hits the existing validation/recovery path rather than an
    // empty take.
    await this.dependencies.sleep(this.config.durationMilliseconds + FIXTURE_CAPTURE_SETTLE_MS)
    this.dependencies.overlayController.requestStop('review')
    await this.waitForPhase('message', COMPLETION_TIMEOUT_MS)
    this.dependencies.overlayController.requestCancel()
    await this.waitForPhase('idle', RECORDING_TIMEOUT_MS)
  }

  private async startComputerUseScenario(): Promise<void> {
    try {
      await this.run()
      if (this.config.scenario !== 'manual') {
        this.dependencies.artifactSink.record({ phase: 'scenario-complete' })
      }
    } catch {
      this.dependencies.artifactSink.record({
        phase: 'scenario-failed',
        errorCode: 'processing-failed'
      })
      this.dependencies.exit(1)
    }
  }

  private async startUntilRecording(): Promise<void> {
    const accepted = await this.dependencies.hotkeyService.requestStart('tray', {
      skipActiveAppDetection: true
    })
    if (!accepted) throw new Error('Fixture scenario recording start was rejected')
    await this.waitForPhase('recording', RECORDING_TIMEOUT_MS)
  }

  private async waitForPhase(
    expected: TranscriptionSessionPhase,
    timeoutMilliseconds: number
  ): Promise<void> {
    const startedAt = Date.now()
    while (this.dependencies.sessionService.getPhase() !== expected) {
      if (Date.now() - startedAt > timeoutMilliseconds) {
        throw new Error(`Fixture scenario timed out waiting for ${expected}`)
      }
      await this.dependencies.sleep(50)
    }
  }

  private async waitForArtifactCount(
    expected: E2eArtifactPhase,
    expectedCount: number,
    timeoutMilliseconds: number
  ): Promise<void> {
    const startedAt = Date.now()
    while (this.dependencies.artifactSink.phaseCount(expected) < expectedCount) {
      if (Date.now() - startedAt > timeoutMilliseconds) {
        throw new Error(`Fixture scenario timed out waiting for ${expected}`)
      }
      await this.dependencies.sleep(50)
    }
  }
}
