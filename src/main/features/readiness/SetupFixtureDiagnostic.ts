import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

import type { SetupFixtureTestResult } from '../../../common/types/readiness'

const FIXTURE_ID = 'known-phrase'

interface FixtureManifestEntry {
  id: string
  file: string
  sha256: string
  expectedText: string | null
}

interface FixtureManifest {
  version: number
  fixtures: FixtureManifestEntry[]
}

export interface FixtureAudioProcessor {
  processAudioBlob(audio: Buffer): Promise<{ cleanup(): void }>
}

export interface FixturePathPort {
  relative(from: string, to: string): string
  isAbsolute(path: string): boolean
  separator: string
}

const systemPathPort: FixturePathPort = { relative, isAbsolute, separator: sep }

/**
 * `relative` keeps containment correct for sibling prefixes such as `audio-copy`
 * and for paths parsed with Windows separators in focused tests.
 */
export const isFixturePathContained = (
  directory: string,
  fixturePath: string,
  pathPort: FixturePathPort = systemPathPort
): boolean => {
  const relativePath = pathPort.relative(directory, fixturePath)
  return (
    relativePath.length > 0 &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${pathPort.separator}`) &&
    !pathPort.isAbsolute(relativePath)
  )
}

/**
 * Verifies the repository's one fixed test fixture for the setup UI. This is a
 * diagnostic only: it neither configures Chromium fake media nor exposes a
 * fixture path, bytes, or an E2E-only capability to renderer code.
 */
export class SetupFixtureDiagnostic {
  public constructor(
    private readonly fixtureDirectory: string,
    private readonly audioProcessor: FixtureAudioProcessor
  ) {}

  public async run(): Promise<SetupFixtureTestResult> {
    try {
      const directory = resolve(this.fixtureDirectory)
      const manifest = this.parseManifest(await readFile(join(directory, 'manifest.json'), 'utf8'))
      const fixture = manifest.fixtures.find((entry) => entry.id === FIXTURE_ID)
      if (!fixture || !this.isSafeFixtureFile(fixture.file)) return this.unavailable()
      const fixturePath = resolve(directory, fixture.file)
      if (!isFixturePathContained(directory, fixturePath)) return this.unavailable()
      const bytes = await readFile(fixturePath)
      const checksum = createHash('sha256').update(bytes).digest('hex')
      if (checksum !== fixture.sha256 || !fixture.expectedText) return this.unavailable()
      const processed = await this.audioProcessor.processAudioBlob(bytes)
      try {
        return {
          success: true,
          message:
            'The fixed fixture recording passed local audio processing without using your microphone or a cloud provider.',
          expectedText: fixture.expectedText
        }
      } finally {
        processed.cleanup()
      }
    } catch {
      return this.unavailable()
    }
  }

  private parseManifest(contents: string): FixtureManifest {
    const value: unknown = JSON.parse(contents)
    if (!value || typeof value !== 'object') throw new Error('Invalid fixture manifest')
    const manifest = value as Partial<FixtureManifest>
    if (manifest.version !== 1 || !Array.isArray(manifest.fixtures))
      throw new Error('Invalid fixture manifest')
    return { version: manifest.version, fixtures: manifest.fixtures }
  }

  private isSafeFixtureFile(file: string): boolean {
    return basename(file) === file && file === 'known.wav'
  }

  private unavailable(): SetupFixtureTestResult {
    return {
      success: false,
      message:
        'The source fixture diagnostic is unavailable. Run the fixture-audio checks from the developer commands instead.'
    }
  }
}
