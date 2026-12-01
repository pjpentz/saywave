import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { resolveE2eFixtureLaunchConfig } from '../src/main/testing/E2eFixtureLaunchConfig.ts'
import { FixtureTranscriptionService } from '../src/main/testing/FixtureTranscriptionService.ts'

const projectRoot = resolve(import.meta.dirname, '..')
const temporaryRoot = mkdtempSync(join(tmpdir(), 'saywave-e2e-fixture-service-'))

const createService = (
  fixtureId = 'known-phrase',
  refinement = 'none'
): FixtureTranscriptionService => {
  const config = resolveE2eFixtureLaunchConfig({
    argv: [
      '--saywave-e2e',
      `--saywave-e2e-fixture=${fixtureId}`,
      `--saywave-e2e-refinement=${refinement}`,
      '--saywave-e2e-scenario=known-review',
      `--user-data-dir=${join(temporaryRoot, 'saywave-e2e-profile')}`
    ],
    appRoot: projectRoot,
    isPackaged: false
  })
  assert.ok(config)
  return new FixtureTranscriptionService(config)
}

test.after(() => rmSync(temporaryRoot, { recursive: true, force: true }))

test('fixture service publishes an available test-only model and no-refinement result', async () => {
  const service = createService()
  assert.deepEqual(await service.getAvailableModels(), [
    {
      id: 'fixture-audio',
      name: 'Fixture audio (E2E only)',
      provider: 'local',
      description: 'Deterministic repository fixture transcription for unattended tests',
      available: true
    }
  ])
  assert.equal(await service.hasAvailableSelectedModel(), true)
  assert.equal(
    await service.transcribeAndRewrite('/not-read-by-fixture-service.wav'),
    'Saywave fixture audio confirms the recording boundary.'
  )
})

test('fixture service applies only its deterministic refinement and returns silence recovery text', async () => {
  assert.equal(
    await createService('known-phrase', 'deterministic').transcribeAndRewrite('/unused.wav'),
    'Fixture refined: Saywave fixture audio confirms the recording boundary.'
  )
  assert.equal(
    await createService('silence').transcribeAndRewrite('/unused.wav'),
    'No speech detected'
  )
})
