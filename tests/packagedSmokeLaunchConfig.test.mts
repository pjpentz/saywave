import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  PACKAGED_SMOKE_STAGES,
  isPackagedSmokeSettingsRoute,
  recordPackagedSmokeReadiness,
  recordPackagedSmokeStage,
  resolvePackagedSmokeLaunchConfig
} from '../src/main/testing/PackagedSmokeLaunchConfig.ts'

const temporaryRoot = mkdtempSync(join(tmpdir(), 'saywave-packaged-smoke-config-'))
const profile = join(temporaryRoot, 'saywave-packaged-smoke-profile')
const smokeArguments = ['--saywave-packaged-smoke', `--user-data-dir=${profile}`]
const smokeEnvironment = {
  SAYWAVE_PACKAGED_SMOKE: '1',
  SAYWAVE_PACKAGED_SMOKE_PROFILE: profile
}

test.after(() => rmSync(temporaryRoot, { recursive: true, force: true }))

test('packaged smoke is a packaged-only double-gated temporary-profile capability', () => {
  assert.equal(
    resolvePackagedSmokeLaunchConfig({
      argv: [],
      env: {},
      isPackaged: true,
      temporaryDirectory: tmpdir()
    }),
    null
  )
  assert.throws(
    () =>
      resolvePackagedSmokeLaunchConfig({
        argv: smokeArguments,
        env: smokeEnvironment,
        isPackaged: false,
        temporaryDirectory: tmpdir()
      }),
    /unavailable in development/
  )
  assert.throws(
    () =>
      resolvePackagedSmokeLaunchConfig({
        argv: smokeArguments,
        env: { SAYWAVE_PACKAGED_SMOKE: '1' },
        isPackaged: true,
        temporaryDirectory: tmpdir()
      }),
    /profile environment gate/
  )
  assert.throws(
    () =>
      resolvePackagedSmokeLaunchConfig({
        argv: [`--user-data-dir=${profile}`],
        env: smokeEnvironment,
        isPackaged: true,
        temporaryDirectory: tmpdir()
      }),
    /requires its argument and environment gate/
  )
  assert.throws(
    () =>
      resolvePackagedSmokeLaunchConfig({
        argv: ['--saywave-packaged-smoke', '--user-data-dir=/outside-temporary-root/Saywave'],
        env: {
          SAYWAVE_PACKAGED_SMOKE: '1',
          SAYWAVE_PACKAGED_SMOKE_PROFILE: '/outside-temporary-root/Saywave'
        },
        isPackaged: true,
        temporaryDirectory: tmpdir()
      }),
    /disposable temporary profile/
  )
  assert.deepEqual(
    resolvePackagedSmokeLaunchConfig({
      argv: smokeArguments,
      env: smokeEnvironment,
      isPackaged: true,
      temporaryDirectory: tmpdir()
    }),
    { userDataDir: profile, forceStartupFailure: false }
  )
})

test('forced startup failure is available only inside the packaged smoke gates', () => {
  assert.throws(
    () =>
      resolvePackagedSmokeLaunchConfig({
        argv: [],
        env: { SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE: '1' },
        isPackaged: false,
        temporaryDirectory: tmpdir()
      }),
    /unavailable in development/
  )
  assert.throws(
    () =>
      resolvePackagedSmokeLaunchConfig({
        argv: smokeArguments,
        env: { ...smokeEnvironment, SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE: 'yes' },
        isPackaged: true,
        temporaryDirectory: tmpdir()
      }),
    /accepts only 1/
  )
  assert.deepEqual(
    resolvePackagedSmokeLaunchConfig({
      argv: smokeArguments,
      env: { ...smokeEnvironment, SAYWAVE_PACKAGED_SMOKE_FORCE_STARTUP_FAILURE: '1' },
      isPackaged: true,
      temporaryDirectory: tmpdir()
    }),
    { userDataDir: profile, forceStartupFailure: true }
  )
})

test('packaged settings evidence accepts only the normalized Settings hash', () => {
  assert.equal(
    isPackagedSmokeSettingsRoute(
      'file:///Applications/Saywave.app/Contents/Resources/index.html#/settings'
    ),
    true
  )
  assert.equal(
    isPackagedSmokeSettingsRoute(
      'file:///Applications/Saywave.app/Contents/Resources/index.html#%2Fsettings'
    ),
    true
  )
  assert.equal(isPackagedSmokeSettingsRoute('http://localhost:5173/#/settings'), true)
  assert.equal(isPackagedSmokeSettingsRoute('file:///renderer/index.html#/history'), false)
  assert.equal(isPackagedSmokeSettingsRoute('not a URL'), false)
})

test('packaged smoke records only main-owned sanitized readiness inside its temporary profile', () => {
  mkdirSync(profile, { recursive: true })
  const config = resolvePackagedSmokeLaunchConfig({
    argv: smokeArguments,
    env: smokeEnvironment,
    isPackaged: true,
    temporaryDirectory: tmpdir()
  })
  assert.ok(config)
  recordPackagedSmokeReadiness(config, {
    mainInitialized: true,
    trayIconNonEmpty: true,
    modelsDirectory: join(profile, 'models'),
    settingsRouteLoaded: true
  })
  const evidencePath = join(profile, 'packaged-smoke-readiness.json')
  assert.equal(existsSync(evidencePath), true)
  assert.deepEqual(JSON.parse(readFileSync(evidencePath, 'utf8')), {
    mainInitialized: true,
    trayIconNonEmpty: true,
    modelsDirectory: join(profile, 'models'),
    settingsRouteLoaded: true
  })
  assert.throws(
    () =>
      recordPackagedSmokeReadiness(config, {
        mainInitialized: true,
        trayIconNonEmpty: true,
        modelsDirectory: '/tmp/outside-profile-models',
        settingsRouteLoaded: true
      }),
    /inside the disposable profile/
  )
})

test('packaged smoke lifecycle diagnostics contain only allowlisted main-process stages', () => {
  const config = resolvePackagedSmokeLaunchConfig({
    argv: smokeArguments,
    env: smokeEnvironment,
    isPackaged: true,
    temporaryDirectory: tmpdir()
  })
  assert.ok(config)
  recordPackagedSmokeStage(config, 'tray-ready')
  assert.deepEqual(
    JSON.parse(readFileSync(join(profile, 'packaged-smoke-lifecycle.json'), 'utf8')),
    { stage: 'tray-ready' }
  )
  assert.deepEqual(PACKAGED_SMOKE_STAGES.includes('initialization-failed'), true)
})
