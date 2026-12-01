import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'

const E2E_MODE_ARGUMENT = '--saywave-e2e'
const FIXTURE_ARGUMENT_PREFIX = '--saywave-e2e-fixture='
const REFINEMENT_ARGUMENT_PREFIX = '--saywave-e2e-refinement='
const SCENARIO_ARGUMENT_PREFIX = '--saywave-e2e-scenario='
const USER_DATA_ARGUMENT_PREFIX = '--user-data-dir='
const FIXTURE_DIRECTORY = 'tests/fixtures/audio'

interface FixtureManifestEntry {
  id: string
  file: string
  sha256: string
  expectedText: string | null
  durationSeconds: number
  format: {
    container: 'wav'
    codec: 'pcm_s16le'
    sampleRate: number
    channels: number
  }
  provenance: string
}

interface FixtureManifest {
  version: 1
  fixtures: FixtureManifestEntry[]
}

export interface E2eFixtureLaunchConfig {
  fixtureId: string
  fixturePath: string
  fixtureChecksum: string
  expectedText: string | null
  durationMilliseconds: number
  refinement: E2eFixtureRefinement
  scenario: E2eFixtureScenario
  userDataDir: string
}

export type E2eFixtureRefinement = 'none' | 'deterministic'

export type E2eFixtureScenario =
  | 'manual'
  | 'computer-review'
  | 'computer-insert'
  | 'known-review'
  | 'deterministic-review'
  | 'cancel'
  | 'silence-recovery'
  | 'too-short-recovery'
  | 'two-consecutive'
  | 'restart'

/**
 * Resolves the one deliberately narrow test capability used by the unattended
 * audio suite. It accepts fixture IDs, never renderer input or arbitrary paths.
 */
export const resolveE2eFixtureLaunchConfig = ({
  argv,
  appRoot,
  isPackaged,
  temporaryDirectory = tmpdir()
}: {
  argv: readonly string[]
  /** Main-process owned Electron app root (`app.getAppPath()`), never renderer input. */
  appRoot: string
  isPackaged: boolean
  temporaryDirectory?: string
}): E2eFixtureLaunchConfig | null => {
  const requestedFixtureValues = getArgumentValues(argv, FIXTURE_ARGUMENT_PREFIX)
  const refinementValues = getArgumentValues(argv, REFINEMENT_ARGUMENT_PREFIX)
  const scenarioValues = getArgumentValues(argv, SCENARIO_ARGUMENT_PREFIX)
  const hasE2eArguments =
    argv.includes(E2E_MODE_ARGUMENT) ||
    requestedFixtureValues.length > 0 ||
    argv.some((argument) => argument.startsWith('--saywave-e2e-'))

  if (!hasE2eArguments) return null
  if (isPackaged) throw new Error('Fixture-audio mode is unavailable in packaged builds')
  if (!argv.includes(E2E_MODE_ARGUMENT)) {
    throw new Error('Fixture-audio mode requires --saywave-e2e')
  }
  if (requestedFixtureValues.length !== 1 || !isFixtureId(requestedFixtureValues[0])) {
    throw new Error('Fixture-audio mode requires exactly one manifest fixture ID')
  }
  if (argv.some((argument) => argument.startsWith('--saywave-e2e-fixture-path'))) {
    throw new Error('Fixture-audio mode does not accept fixture paths')
  }
  const refinement = refinementValues[0] ?? 'none'
  if (refinementValues.length > 1 || !isE2eFixtureRefinement(refinement)) {
    throw new Error('Fixture-audio mode accepts only allowlisted refinement modes')
  }
  const scenario = scenarioValues[0]
  if (scenarioValues.length !== 1 || !isE2eFixtureScenario(scenario)) {
    throw new Error('Fixture-audio mode requires exactly one allowlisted scenario')
  }

  const profileValues = getArgumentValues(argv, USER_DATA_ARGUMENT_PREFIX)
  if (
    profileValues.length !== 1 ||
    !isIsolatedTemporaryProfile(profileValues[0], temporaryDirectory)
  ) {
    throw new Error('Fixture-audio mode requires an isolated absolute temporary user-data profile')
  }

  const fixtureDirectory = resolveAppFixtureDirectory(appRoot)
  const manifest = readManifest(resolve(fixtureDirectory, 'manifest.json'))
  const fixture = manifest.fixtures.find((entry) => entry.id === requestedFixtureValues[0])
  if (!fixture) throw new Error(`Unknown fixture-audio ID: ${requestedFixtureValues[0]}`)

  const fixturePath = resolveFixturePath(fixtureDirectory, fixture)
  verifyFixtureChecksum(fixturePath, fixture.sha256)

  return {
    fixtureId: fixture.id,
    fixturePath,
    fixtureChecksum: fixture.sha256,
    expectedText: fixture.expectedText,
    durationMilliseconds: Math.ceil(fixture.durationSeconds * 1000),
    refinement,
    scenario,
    userDataDir: resolve(profileValues[0])
  }
}

const getArgumentValues = (argv: readonly string[], prefix: string): string[] =>
  argv
    .filter((argument) => argument.startsWith(prefix))
    .map((argument) => argument.slice(prefix.length))

const isFixtureId = (value: string | undefined): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value)

const isE2eFixtureRefinement = (value: string | undefined): value is E2eFixtureRefinement =>
  value === 'none' || value === 'deterministic'

const isE2eFixtureScenario = (value: string | undefined): value is E2eFixtureScenario =>
  value === 'manual' ||
  value === 'computer-review' ||
  value === 'computer-insert' ||
  value === 'known-review' ||
  value === 'deterministic-review' ||
  value === 'cancel' ||
  value === 'silence-recovery' ||
  value === 'too-short-recovery' ||
  value === 'two-consecutive' ||
  value === 'restart'

const isIsolatedTemporaryProfile = (
  profile: string | undefined,
  temporaryDirectory: string
): boolean => {
  if (!profile || !isAbsolute(profile)) return false
  const resolvedProfile = resolve(profile)
  const resolvedTemporaryDirectory = resolve(temporaryDirectory)
  const pathWithinTemporaryDirectory = relative(resolvedTemporaryDirectory, resolvedProfile)
  return (
    pathWithinTemporaryDirectory.length > 0 &&
    !pathWithinTemporaryDirectory.startsWith(`..${sep}`) &&
    pathWithinTemporaryDirectory !== '..' &&
    basename(resolvedProfile).startsWith('saywave-e2e-')
  )
}

const readManifest = (manifestPath: string): FixtureManifest => {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    throw new Error('Fixture-audio manifest could not be read')
  }
  if (!isFixtureManifest(parsed)) throw new Error('Fixture-audio manifest is invalid')
  return parsed
}

const isFixtureManifest = (value: unknown): value is FixtureManifest => {
  if (!value || typeof value !== 'object') return false
  const manifest = value as Partial<FixtureManifest>
  return (
    manifest.version === 1 &&
    Array.isArray(manifest.fixtures) &&
    manifest.fixtures.length > 0 &&
    manifest.fixtures.every(isFixtureManifestEntry) &&
    new Set(manifest.fixtures.map((fixture) => fixture.id)).size === manifest.fixtures.length
  )
}

const isFixtureManifestEntry = (value: unknown): value is FixtureManifestEntry => {
  if (!value || typeof value !== 'object') return false
  const fixture = value as Partial<FixtureManifestEntry>
  return (
    isFixtureId(fixture.id) &&
    typeof fixture.file === 'string' &&
    /^[a-z][a-z0-9-]{0,63}\.wav$/.test(fixture.file) &&
    typeof fixture.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(fixture.sha256) &&
    (fixture.expectedText === null || typeof fixture.expectedText === 'string') &&
    typeof fixture.durationSeconds === 'number' &&
    fixture.durationSeconds > 0 &&
    isFixtureFormat(fixture.format) &&
    typeof fixture.provenance === 'string' &&
    fixture.provenance.length > 0
  )
}

const isFixtureFormat = (value: unknown): value is FixtureManifestEntry['format'] => {
  if (!value || typeof value !== 'object') return false
  const format = value as Partial<FixtureManifestEntry['format']>
  return (
    format.container === 'wav' &&
    format.codec === 'pcm_s16le' &&
    format.sampleRate === 16000 &&
    format.channels === 1
  )
}

const resolveFixturePath = (fixtureDirectory: string, fixture: FixtureManifestEntry): string => {
  const resolvedPath = resolve(fixtureDirectory, fixture.file)
  if (relative(fixtureDirectory, resolvedPath).startsWith('..') || !existsSync(resolvedPath)) {
    throw new Error('Fixture-audio file is missing or outside the allowlisted directory')
  }
  const realFixtureDirectory = realpathSync(fixtureDirectory)
  const realFixturePath = realpathSync(resolvedPath)
  if (relative(realFixtureDirectory, realFixturePath).startsWith('..')) {
    throw new Error('Fixture-audio file resolves outside the allowlisted directory')
  }
  return realFixturePath
}

const resolveAppFixtureDirectory = (appRoot: string): string => {
  if (!isAbsolute(appRoot)) throw new Error('Fixture-audio app root must be absolute')
  const fixtureDirectory = resolve(appRoot, FIXTURE_DIRECTORY)
  if (!existsSync(resolve(fixtureDirectory, 'manifest.json'))) {
    throw new Error('Fixture-audio manifest could not be read')
  }
  return fixtureDirectory
}

const verifyFixtureChecksum = (fixturePath: string, expectedChecksum: string): void => {
  const actualChecksum = createHash('sha256').update(readFileSync(fixturePath)).digest('hex')
  if (actualChecksum !== expectedChecksum)
    throw new Error('Fixture-audio checksum verification failed')
}
