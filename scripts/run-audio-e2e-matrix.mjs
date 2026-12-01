/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cases = [
  { scenario: 'known-review', fixture: 'known-phrase', refinement: 'none' },
  { scenario: 'deterministic-review', fixture: 'known-phrase', refinement: 'deterministic' },
  { scenario: 'cancel', fixture: 'known-phrase', refinement: 'none' },
  { scenario: 'silence-recovery', fixture: 'silence', refinement: 'none' },
  { scenario: 'too-short-recovery', fixture: 'too-short', refinement: 'none' },
  { scenario: 'two-consecutive', fixture: 'known-phrase', refinement: 'none' }
]

const runCase = (testCase, extraEnvironment = {}) => {
  const result = spawnSync(process.execPath, ['scripts/run-audio-e2e.mjs'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: {
      ...process.env,
      SAYWAVE_E2E_SCENARIO: testCase.scenario,
      SAYWAVE_E2E_FIXTURE_ID: testCase.fixture,
      SAYWAVE_E2E_REFINEMENT: testCase.refinement,
      ...extraEnvironment
    }
  })
  process.stdout.write(result.stdout)
  if (result.status !== 0) {
    process.stderr.write(result.stderr.slice(-4_000))
    process.exit(result.status ?? 1)
  }
}

for (const testCase of cases) runCase(testCase)

const restartRoot = mkdtempSync(join(tmpdir(), 'saywave-e2e-restart-'))
const restartProfile = join(restartRoot, 'saywave-e2e-restart-profile')
try {
  const restartCase = { scenario: 'restart', fixture: 'known-phrase', refinement: 'none' }
  runCase(restartCase, { SAYWAVE_E2E_USER_DATA_DIR: restartProfile })
  runCase(restartCase, { SAYWAVE_E2E_USER_DATA_DIR: restartProfile })
  const historyIndexEntries = readdirSync(join(restartProfile, 'history-index')).filter((file) =>
    file.endsWith('.json')
  )
  if (historyIndexEntries.length < 2) {
    throw new Error('Restart scenario did not preserve two fixture history items')
  }
  console.log(JSON.stringify({ success: true, scenario: 'restart-persistence', items: 2 }))
} finally {
  rmSync(restartRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
}
