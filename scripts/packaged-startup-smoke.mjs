/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import {
  clearPackagedSmokeMarkers,
  isReadinessInvariant,
  readinessInvariantFailures
} from './packaged-smoke-readiness.mjs'

const projectRoot = resolve(import.meta.dirname, '..')
const argumentValue = (name) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const artifactArgument = argumentValue('--artifact') ?? process.env.SAYWAVE_PACKAGED_ARTIFACT
const artifactRoot = artifactArgument ? resolve(projectRoot, artifactArgument) : undefined
const KNOWN_STAGES = new Set([
  'profile-configured',
  'electron-ready',
  'model-path-ready',
  'services-ready',
  'tray-ready',
  'settings-route-loaded',
  'startup-ready',
  'initialization-failed'
])

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
const exitResult = (child) =>
  child.exitCode !== null || child.signalCode !== null
    ? { code: child.exitCode, signal: child.signalCode }
    : null
const waitForExit = (child, timeoutMilliseconds) => {
  const existing = exitResult(child)
  if (existing) return Promise.resolve(existing)
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (callback) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      child.off('exit', onExit)
      child.off('error', onError)
      callback()
    }
    const onExit = (code, signal) => finish(() => resolve({ code, signal }))
    const onError = () => finish(() => reject(new Error('process failed to start')))
    const timeout = setTimeout(
      () => finish(() => reject(new Error('process did not exit in time'))),
      timeoutMilliseconds
    )
    child.once('exit', onExit)
    child.once('error', onError)
    const completedAfterListeners = exitResult(child)
    if (completedAfterListeners) finish(() => resolve(completedAfterListeners))
  })
}
const terminateChild = async (child) => {
  if (exitResult(child)) return
  child.kill('SIGTERM')
  try {
    await waitForExit(child, 3_000)
  } catch {
    if (!exitResult(child)) child.kill('SIGKILL')
    try {
      await waitForExit(child, 2_000)
    } catch {
      // Cleanup cannot safely expose child output; the bounded failure report records its exit state.
    }
  }
}
const lifecycleStage = (profile) => {
  const markerPath = join(profile, 'packaged-smoke-lifecycle.json')
  if (!existsSync(markerPath)) return 'no-marker'
  try {
    const value = JSON.parse(readFileSync(markerPath, 'utf8'))
    return typeof value?.stage === 'string' && KNOWN_STAGES.has(value.stage)
      ? value.stage
      : 'invalid-marker'
  } catch {
    return 'invalid-marker'
  }
}
const childDiagnostic = ({ child, logs }) => ({
  exitCode: child.exitCode,
  signalCode: child.signalCode,
  logBytes: logs.reduce((total, entry) => total + entry.length, 0),
  runtimeCompilationMentioned: logs.some((entry) => /\bmake\b/.test(entry))
})
const assertReadiness = async (child, profile, logs) => {
  const evidencePath = join(profile, 'packaged-smoke-readiness.json')
  for (let elapsed = 0; elapsed < 12_000; elapsed += 100) {
    if (exitResult(child)) throw new Error('packaged app exited before readiness evidence')
    if (existsSync(evidencePath)) {
      const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'))
      const failedInvariants = readinessInvariantFailures({
        evidence,
        expectedModelsDirectory: join(profile, 'models'),
        runtimeCompilationMentioned: logs.some((entry) => /\bmake\b/.test(entry))
      })
      if (failedInvariants.length > 0) {
        const failure = new Error('packaged readiness evidence is incomplete or unsafe')
        failure.failedInvariants = failedInvariants
        throw failure
      }
      if (lifecycleStage(profile) === 'startup-ready') return evidence
    }
    await wait(100)
  }
  throw new Error('packaged app did not record readiness evidence in time')
}

if (!artifactRoot || basename(artifactRoot) !== 'Saywave.app' || !existsSync(artifactRoot)) {
  console.error('Packaged smoke requires --artifact <unpacked Saywave.app>.')
  process.exitCode = 1
} else {
  const executableName = artifactRoot.endsWith('.app') ? basename(artifactRoot, '.app') : 'Saywave'
  const executable = artifactRoot.endsWith('.app')
    ? join(artifactRoot, 'Contents', 'MacOS', executableName)
    : join(artifactRoot, executableName)
  if (!existsSync(executable)) {
    console.error(`Packaged startup executable is missing: ${executable}`)
    process.exitCode = 1
  } else {
    const temporaryRoot = mkdtempSync(join(tmpdir(), 'saywave-packaged-smoke-'))
    const profile = join(temporaryRoot, 'saywave-packaged-smoke-profile')
    const launchedChildren = []
    const launch = () => {
      const logs = []
      const child = spawn(executable, ['--saywave-packaged-smoke', `--user-data-dir=${profile}`], {
        cwd: temporaryRoot,
        env: {
          ...process.env,
          SAYWAVE_PACKAGED_SMOKE: '1',
          SAYWAVE_PACKAGED_SMOKE_PROFILE: profile
        },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const record = { child, logs }
      launchedChildren.push(record)
      const append = (chunk) => {
        if (logs.reduce((total, entry) => total + entry.length, 0) < 24 * 1024) {
          logs.push(String(chunk).slice(0, 4096))
        }
      }
      child.stdout.on('data', append)
      child.stderr.on('data', append)
      return record
    }

    try {
      const first = launch()
      await assertReadiness(first.child, profile, first.logs)

      const second = launch()
      await waitForExit(second.child, 5_000)
      if (exitResult(first.child)) throw new Error('first instance exited during second launch')

      await terminateChild(first.child)
      if (!exitResult(first.child)) throw new Error('first instance did not exit during cleanup')
      clearPackagedSmokeMarkers(profile)

      const restarted = launch()
      await assertReadiness(restarted.child, profile, restarted.logs)
      await terminateChild(restarted.child)
      console.log(
        JSON.stringify({
          suite: 'packaged-startup-smoke',
          result: 'passed',
          profileReused: true,
          singleInstanceEnforced: true,
          finalStage: lifecycleStage(profile)
        })
      )
    } catch (error) {
      const failedInvariants =
        error instanceof Error && Array.isArray(error.failedInvariants)
          ? error.failedInvariants.filter(isReadinessInvariant)
          : []
      console.error(
        JSON.stringify({
          suite: 'packaged-startup-smoke',
          result: 'failed',
          detail: error instanceof Error ? error.message : 'unknown failure',
          lastStage: lifecycleStage(profile),
          ...(failedInvariants.length > 0 ? { failedInvariants } : {}),
          children: launchedChildren.map(childDiagnostic)
        })
      )
      process.exitCode = 1
    } finally {
      await Promise.allSettled(launchedChildren.map(({ child }) => terminateChild(child)))
      rmSync(temporaryRoot, { recursive: true, force: true })
    }
  }
}
