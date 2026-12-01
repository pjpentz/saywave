import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { E2eFixtureLaunchConfig } from './E2eFixtureLaunchConfig'

export type E2eArtifactPhase =
  | 'launch-configured'
  | 'main-ready'
  | 'audio-blob-received'
  | 'audio-converted'
  | 'audio-validated'
  | 'transcription-complete'
  | 'external-inserted'
  | 'cleanup-complete'
  | 'scenario-complete'
  | 'scenario-failed'
  | 'processing-failed'

export interface E2eArtifactEvent {
  phase: E2eArtifactPhase
  actualText?: string | null
  errorCode?: 'processing-failed'
  durationMs?: number
}

export interface SessionArtifactSink {
  record(event: E2eArtifactEvent): void
}

export const NOOP_SESSION_ARTIFACT_SINK: SessionArtifactSink = {
  record: () => undefined
}

/** Writes test-only transcript evidence inside the already validated temporary profile. */
export class E2eArtifactSink implements SessionArtifactSink {
  public readonly artifactPath: string
  private readonly config: E2eFixtureLaunchConfig
  private readonly startedAt = Date.now()
  private readonly events: Array<E2eArtifactEvent & { atMs: number }> = []

  constructor(config: E2eFixtureLaunchConfig) {
    this.config = config
    const directory = join(config.userDataDir, 'e2e-artifacts')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    this.artifactPath = join(directory, 'fixture-audio.json')
    this.record({ phase: 'launch-configured' })
  }

  public record(event: E2eArtifactEvent): void {
    this.events.push({ ...event, atMs: Date.now() - this.startedAt })
    writeFileSync(
      this.artifactPath,
      `${JSON.stringify(
        {
          fixture: {
            id: this.config.fixtureId,
            checksum: this.config.fixtureChecksum,
            expectedText: this.expectedResult(),
            refinement: this.config.refinement,
            scenario: this.config.scenario
          },
          events: this.events
        },
        null,
        2
      )}\n`,
      { mode: 0o600 }
    )
  }

  public hasPhase(phase: E2eArtifactPhase): boolean {
    return this.phaseCount(phase) > 0
  }

  public phaseCount(phase: E2eArtifactPhase): number {
    return this.events.filter((event) => event.phase === phase).length
  }

  private expectedResult(): string | null {
    if (!this.config.expectedText) return null
    return this.config.refinement === 'deterministic'
      ? `Fixture refined: ${this.config.expectedText}`
      : this.config.expectedText
  }
}
