import assert from 'node:assert/strict'
import { mkdtempSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { resolveE2eFixtureLaunchConfig } from '../src/main/testing/E2eFixtureLaunchConfig.ts'

const projectRoot = resolve(import.meta.dirname, '..')
const temporaryRoot = mkdtempSync(join(tmpdir(), 'saywave-e2e-fixture-test-'))
const userDataDir = join(temporaryRoot, 'saywave-e2e-profile')

const fixtureArguments = (fixtureId = 'known-phrase'): string[] => [
  '--saywave-e2e',
  `--saywave-e2e-fixture=${fixtureId}`,
  '--saywave-e2e-scenario=known-review',
  `--user-data-dir=${userDataDir}`
]

test.after(() => rmSync(temporaryRoot, { recursive: true, force: true }))

test('normal launches cannot enable fake media', () => {
  assert.equal(
    resolveE2eFixtureLaunchConfig({ argv: [], appRoot: projectRoot, isPackaged: false }),
    null
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: ['--saywave-e2e-fixture=known-phrase'],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /requires --saywave-e2e/
  )
})

test('fixture mode resolves only from an absolute main-owned app root', () => {
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: fixtureArguments(),
        appRoot: 'relative-project-root',
        isPackaged: false
      }),
    /app root must be absolute/
  )
})

test('fixture mode is development-only and requires an isolated temporary profile', () => {
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: fixtureArguments(),
        appRoot: projectRoot,
        isPackaged: true
      }),
    /unavailable in packaged builds/
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: [
          '--saywave-e2e',
          '--saywave-e2e-fixture=known-phrase',
          '--saywave-e2e-scenario=known-review',
          '--user-data-dir=/outside-temporary-root/Saywave'
        ],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /isolated absolute temporary user-data profile/
  )
})

test('fixture refinement is opt-in and restricted to the deterministic allowlist', () => {
  const deterministic = resolveE2eFixtureLaunchConfig({
    argv: [...fixtureArguments(), '--saywave-e2e-refinement=deterministic'],
    appRoot: projectRoot,
    isPackaged: false
  })
  assert.equal(deterministic?.refinement, 'deterministic')
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: [...fixtureArguments(), '--saywave-e2e-refinement=network'],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /only allowlisted refinement modes/
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: ['--saywave-e2e-refinement=deterministic'],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /requires --saywave-e2e/
  )
})

test('fixture scenarios are explicit and limited to the unattended suite catalog', () => {
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: [...fixtureArguments(), '--saywave-e2e-scenario=cancel'],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /requires exactly one allowlisted scenario/
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: fixtureArguments().filter(
          (argument) => !argument.startsWith('--saywave-e2e-scenario=')
        ),
        appRoot: projectRoot,
        isPackaged: false
      }),
    /requires exactly one allowlisted scenario/
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: [...fixtureArguments(), '--saywave-e2e-scenario=arbitrary-command'],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /requires exactly one allowlisted scenario/
  )
})

test('only verified manifest IDs resolve to fixture files', () => {
  const config = resolveE2eFixtureLaunchConfig({
    argv: fixtureArguments(),
    appRoot: projectRoot,
    isPackaged: false
  })
  assert.equal(config?.fixtureId, 'known-phrase')
  assert.equal(config?.expectedText, 'Saywave fixture audio confirms the recording boundary.')
  assert.equal(config?.durationMilliseconds, 3271)
  assert.match(config?.fixturePath ?? '', /tests\/fixtures\/audio\/known\.wav$/)

  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: fixtureArguments('../known.wav'),
        appRoot: projectRoot,
        isPackaged: false
      }),
    /manifest fixture ID/
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: [...fixtureArguments(), '--saywave-e2e-fixture-path=/tmp/audio.wav'],
        appRoot: projectRoot,
        isPackaged: false
      }),
    /does not accept fixture paths/
  )
  assert.throws(
    () =>
      resolveE2eFixtureLaunchConfig({
        argv: fixtureArguments('missing-fixture'),
        appRoot: projectRoot,
        isPackaged: false
      }),
    /Unknown fixture-audio ID/
  )
})

test('checksum verification rejects a tampered allowlisted fixture', () => {
  const copiedRoot = mkdtempSync(join(tmpdir(), 'saywave-e2e-fixture-copy-'))
  try {
    cpSync(join(projectRoot, 'tests/fixtures/audio'), join(copiedRoot, 'tests/fixtures/audio'), {
      recursive: true
    })
    const knownPath = join(copiedRoot, 'tests/fixtures/audio/known.wav')
    writeFileSync(knownPath, Buffer.concat([readFileSync(knownPath), Buffer.from([0])]))
    assert.throws(
      () =>
        resolveE2eFixtureLaunchConfig({
          argv: fixtureArguments(),
          appRoot: copiedRoot,
          isPackaged: false
        }),
      /checksum verification failed/
    )
  } finally {
    rmSync(copiedRoot, { recursive: true, force: true })
  }
})
