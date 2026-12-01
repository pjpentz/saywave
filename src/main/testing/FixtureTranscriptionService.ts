import type { TranscriptionModel } from '../features/transcription/providers/ITranscriptionProvider'
import type { TranscriptionWorkflowService } from '../features/transcription/TranscriptionWorkflowService'
import type { E2eFixtureLaunchConfig } from './E2eFixtureLaunchConfig'

/**
 * Deterministic E2E-only service. It is composed only after launch config has
 * verified a repository fixture, so it never opens a model, network client, or keychain.
 */
export class FixtureTranscriptionService implements TranscriptionWorkflowService {
  private readonly config: E2eFixtureLaunchConfig

  constructor(config: E2eFixtureLaunchConfig) {
    this.config = config
  }

  public async getAvailableModels(): Promise<TranscriptionModel[]> {
    return [
      {
        id: 'fixture-audio',
        name: 'Fixture audio (E2E only)',
        provider: 'local',
        description: 'Deterministic repository fixture transcription for unattended tests',
        available: true
      }
    ]
  }

  public async hasAvailableSelectedModel(): Promise<boolean> {
    return true
  }

  public async transcribeAndRewrite(audioFilePath: string, bundleId?: string): Promise<string> {
    void audioFilePath
    void bundleId
    const transcript = this.config.expectedText
    if (!transcript) return 'No speech detected'
    return this.config.refinement === 'deterministic'
      ? `Fixture refined: ${transcript}`
      : transcript
  }

  public getExpectedResult(): string | null {
    if (!this.config.expectedText) return null
    return this.config.refinement === 'deterministic'
      ? `Fixture refined: ${this.config.expectedText}`
      : this.config.expectedText
  }
}
