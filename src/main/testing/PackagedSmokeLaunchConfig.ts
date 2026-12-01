import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

const PACKAGED_SMOKE_ARGUMENT = '--saywave-packaged-smoke'
const USER_DATA_ARGUMENT_PREFIX = '--user-data-dir='

export interface PackagedSmokeLaunchConfig {
  userDataDir: string
  forceStartupFailure: boolean
}

/** Validates the only renderer route permitted in packaged startup evidence. */
export const isPackagedSmokeSettingsRoute = (url: string): boolean => {
  try {
    // Electron 42+ serializes a leading slash supplied through loadFile({ hash }) as %2F.
    // Decode only for this exact test-owned Settings-route observation; navigation policy remains
    // responsible for admitting renderer URLs.
    return decodeURIComponent(new URL(url).hash) === '#/settings'
  } catch {
    return false
  }
}

export const PACKAGED_SMOKE_STAGES = [
  'profile-configured',
  'electron-ready',
  'model-path-ready',
  'services-ready',
  'tray-ready',
  'settings-route-loaded',
  'startup-ready',
  'initialization-failed'
] as const

export type PackagedSmokeStage = (typeof PACKAGED_SMOKE_STAGES)[number]

/**
 * Resolves the packaged-only startup probe before Electron is ready. The two independent gates
 * prevent an ordinary packaged launch (or any development launch) from enabling test behavior.
 */
export const resolvePackagedSmokeLaunchConfig = ({
  argv,
  env,
  isPackaged,
  temporaryDirectory = tmpdir()
}: {
  argv: readonly string[]
  env: NodeJS.ProcessEnv
  isPackaged: boolean
  temporaryDirectory?: string
}): PackagedSmokeLaunchConfig | null => {
  const hasArgument = argv.includes(PACKAGED_SMOKE_ARGUMENT)
  const hasEnvironmentGate =
    env.SAYWAVE_PACKAGED_SMOKE !== undefined ||
    env.SAYWAVE_PACKAGED_SMOKE_PROFILE !== undefined ||
    env.SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE !== undefined
  if (!hasArgument && !hasEnvironmentGate) return null

  if (!isPackaged) throw new Error('Packaged smoke mode is unavailable in development builds')
  if (!hasArgument || env.SAYWAVE_PACKAGED_SMOKE !== '1') {
    throw new Error('Packaged smoke mode requires its argument and environment gate')
  }
  if (argv.some((argument) => argument.startsWith('--saywave-packaged-smoke='))) {
    throw new Error('Packaged smoke mode does not accept argument values')
  }

  const profiles = argumentValues(argv, USER_DATA_ARGUMENT_PREFIX)
  if (profiles.length !== 1 || !isTemporarySmokeProfile(profiles[0], temporaryDirectory)) {
    throw new Error('Packaged smoke mode requires one absolute disposable temporary profile')
  }
  const userDataDir = resolve(profiles[0])
  if (env.SAYWAVE_PACKAGED_SMOKE_PROFILE !== userDataDir) {
    throw new Error('Packaged smoke mode profile environment gate does not match its profile')
  }
  if (
    env.SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE !== undefined &&
    env.SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE !== '1'
  ) {
    throw new Error('Packaged smoke startup failure gate accepts only 1')
  }
  return {
    userDataDir,
    forceStartupFailure: env.SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE === '1'
  }
}

/** Writes only sanitized lifecycle evidence inside the disposable profile. */
export const recordPackagedSmokeReadiness = (
  config: PackagedSmokeLaunchConfig,
  evidence: {
    mainInitialized: boolean
    trayIconNonEmpty: boolean
    modelsDirectory: string
    settingsRouteLoaded: boolean
  }
): void => {
  if (!isWithin(config.userDataDir, evidence.modelsDirectory)) {
    throw new Error('Packaged smoke model directory must remain inside the disposable profile')
  }
  writeFileSync(
    join(config.userDataDir, 'packaged-smoke-readiness.json'),
    JSON.stringify({ ...evidence, modelsDirectory: resolve(evidence.modelsDirectory) })
  )
}

/** Records an allowlisted main-process lifecycle stage for failure diagnostics only. */
export const recordPackagedSmokeStage = (
  config: PackagedSmokeLaunchConfig,
  stage: PackagedSmokeStage
): void => {
  mkdirSync(config.userDataDir, { recursive: true, mode: 0o700 })
  writeFileSync(
    join(config.userDataDir, 'packaged-smoke-lifecycle.json'),
    JSON.stringify({ stage })
  )
}

const argumentValues = (argv: readonly string[], prefix: string): string[] =>
  argv
    .filter((argument) => argument.startsWith(prefix))
    .map((argument) => argument.slice(prefix.length))

const isTemporarySmokeProfile = (
  profile: string | undefined,
  temporaryDirectory: string
): boolean => {
  if (!profile || !isAbsolute(profile)) return false
  const resolvedProfile = resolve(profile)
  return (
    basename(resolvedProfile).startsWith('saywave-packaged-smoke-') &&
    isWithin(resolve(temporaryDirectory), resolvedProfile)
  )
}

const isWithin = (root: string, candidate: string): boolean => {
  const pathFromRoot = relative(resolve(root), resolve(candidate))
  return (
    pathFromRoot.length > 0 &&
    pathFromRoot !== '..' &&
    !pathFromRoot.startsWith(`..${sep}`) &&
    existsSync(resolve(root))
  )
}
