/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

const projectRoot = process.cwd()
const fixtureId = process.env.SAYWAVE_E2E_FIXTURE_ID || 'known-phrase'
const scenario = process.env.SAYWAVE_E2E_SCENARIO || 'known-review'
const refinement = process.env.SAYWAVE_E2E_REFINEMENT || 'none'
const retainArtifacts = process.env.SAYWAVE_E2E_RETAIN_ARTIFACTS === '1'
const suppliedUserDataDir = process.env.SAYWAVE_E2E_USER_DATA_DIR
const ownsRunRoot = !suppliedUserDataDir
const runRoot = ownsRunRoot ? mkdtempSync(join(tmpdir(), 'saywave-e2e-audio-')) : null
const userDataDir = suppliedUserDataDir
  ? validateSuppliedUserDataDir(suppliedUserDataDir)
  : join(runRoot, 'saywave-e2e-profile')
const artifactPath = join(userDataDir, 'e2e-artifacts', 'fixture-audio.json')
const timeoutMs = 45_000

const child = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  [
    'electron-vite',
    'dev',
    '--',
    '--saywave-e2e',
    `--saywave-e2e-fixture=${fixtureId}`,
    `--saywave-e2e-refinement=${refinement}`,
    `--saywave-e2e-scenario=${scenario}`,
    `--user-data-dir=${userDataDir}`
  ],
  {
    cwd: projectRoot,
    env: { ...process.env, SAYWAVE_E2E_AUDIO: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  }
)

let output = ''
let finished = false
let timeout
const capture = (chunk) => {
  output += chunk.toString()
  if (output.length > 12_000) output = output.slice(-12_000)
  if (
    /Fixture-audio manifest could not be read|App threw an error|Uncaught Exception/i.test(output)
  ) {
    child.kill('SIGTERM')
    finish(1, 'fatal-child-output')
  }
}
child.stdout.on('data', capture)
child.stderr.on('data', capture)

const cleanup = () => {
  if (!retainArtifacts && runRoot) {
    rmSync(runRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

function validateSuppliedUserDataDir(candidate) {
  if (!isAbsolute(candidate)) throw new Error('Supplied E2E profile must be absolute')
  const resolved = resolve(candidate)
  const temporaryDirectory = resolve(tmpdir())
  const withinTemporaryDirectory = relative(temporaryDirectory, resolved)
  if (
    !withinTemporaryDirectory ||
    withinTemporaryDirectory === '..' ||
    withinTemporaryDirectory.startsWith(`..${sep}`) ||
    !basename(resolved).startsWith('saywave-e2e-')
  ) {
    throw new Error('Supplied E2E profile must be a saywave-e2e-* directory under OS temp')
  }
  return resolved
}

const finish = (code, reason) => {
  if (finished) return
  finished = true
  clearTimeout(timeout)
  const artifact = (() => {
    try {
      return JSON.parse(readFileSync(artifactPath, 'utf8'))
    } catch {
      return null
    }
  })()
  const completed = artifact?.events?.some((event) => event.phase === 'scenario-complete')
  const failed = artifact?.events?.some((event) => event.phase === 'scenario-failed')
  const success = code === 0 && completed && !failed
  console.log(
    JSON.stringify({
      success,
      scenario,
      fixtureId,
      artifactPath: retainArtifacts ? artifactPath : '[removed after verification]',
      phaseCount: artifact?.events?.length ?? 0,
      reason
    })
  )
  if (!success && output.trim()) console.error(output.trim().slice(-4000))
  cleanup()
  process.exitCode = success ? 0 : 1
}

timeout = setTimeout(() => {
  child.kill('SIGTERM')
  setTimeout(() => child.kill('SIGKILL'), 2_000).unref()
  finish(1, 'timeout')
}, timeoutMs)

child.once('error', (error) => finish(1, error.message))
child.once('exit', (code, signal) => finish(code ?? 1, signal ?? 'exit'))
