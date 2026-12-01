import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { E2eArtifactSink } from '../src/main/testing/E2eArtifactSink.ts'
import { resolveE2eFixtureLaunchConfig } from '../src/main/testing/E2eFixtureLaunchConfig.ts'

const projectRoot = resolve(import.meta.dirname, '..')
const temporaryRoot = mkdtempSync(join(tmpdir(), 'saywave-e2e-artifact-test-'))

test.after(() => rmSync(temporaryRoot, { recursive: true, force: true }))

test('fixture artifact sink stores expected and actual text only inside the temporary profile', () => {
  const config = resolveE2eFixtureLaunchConfig({
    argv: [
      '--saywave-e2e',
      '--saywave-e2e-fixture=known-phrase',
      '--saywave-e2e-refinement=deterministic',
      '--saywave-e2e-scenario=deterministic-review',
      `--user-data-dir=${join(temporaryRoot, 'saywave-e2e-profile')}`
    ],
    appRoot: projectRoot,
    isPackaged: false
  })
  assert.ok(config)
  const sink = new E2eArtifactSink(config)
  sink.record({
    phase: 'transcription-complete',
    actualText: 'Fixture refined: Saywave fixture audio confirms the recording boundary.'
  })
  sink.record({ phase: 'cleanup-complete' })

  const artifact = JSON.parse(readFileSync(sink.artifactPath, 'utf8'))
  assert.match(sink.artifactPath, /saywave-e2e-profile\/e2e-artifacts\/fixture-audio\.json$/)
  assert.equal(artifact.fixture.id, 'known-phrase')
  assert.equal(artifact.fixture.refinement, 'deterministic')
  assert.equal(artifact.fixture.scenario, 'deterministic-review')
  assert.equal(
    artifact.fixture.expectedText,
    'Fixture refined: Saywave fixture audio confirms the recording boundary.'
  )
  assert.equal(artifact.events.at(-1).phase, 'cleanup-complete')
})
