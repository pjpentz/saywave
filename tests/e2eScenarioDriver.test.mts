import assert from 'node:assert/strict'
import test from 'node:test'

import { E2eScenarioDriver } from '../src/main/testing/E2eScenarioDriver.ts'
import type { E2eFixtureLaunchConfig } from '../src/main/testing/E2eFixtureLaunchConfig.ts'
import type { E2eArtifactPhase } from '../src/main/testing/E2eArtifactSink.ts'
import type { TranscriptionSessionPhase } from '../src/common/types/transcriptionSession.ts'

const configFor = (scenario: E2eFixtureLaunchConfig['scenario']): E2eFixtureLaunchConfig => ({
  fixtureId: 'known-phrase',
  fixturePath: '/tmp/known.wav',
  fixtureChecksum: 'a'.repeat(64),
  expectedText: 'fixture text',
  durationMilliseconds: 0,
  refinement: 'none',
  scenario,
  userDataDir: '/tmp/saywave-e2e-profile'
})

const createDependencies = (
  recovery = false
): {
  events: E2eArtifactPhase[]
  getExits: () => number[]
  getStarts: () => number
  getSleeps: () => number[]
  dependencies: ConstructorParameters<typeof E2eScenarioDriver>[1]
} => {
  let phase: TranscriptionSessionPhase = 'idle'
  let starts = 0
  const exits: number[] = []
  const sleeps: number[] = []
  const events: E2eArtifactPhase[] = []
  return {
    events,
    getExits: () => exits,
    getStarts: () => starts,
    getSleeps: () => sleeps,
    dependencies: {
      hotkeyService: {
        requestStart: async () => {
          starts += 1
          phase = 'recording'
          return true
        }
      },
      overlayController: {
        requestStop: () => {
          phase = recovery ? 'message' : 'idle'
          events.push('cleanup-complete')
        },
        requestCancel: () => {
          phase = 'idle'
        }
      },
      sessionService: { getPhase: () => phase },
      artifactSink: {
        record: ({ phase: next }: { phase: E2eArtifactPhase }) => events.push(next),
        phaseCount: (expected: E2eArtifactPhase) =>
          events.filter((event) => event === expected).length
      },
      exit: (code) => exits.push(code),
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds)
      }
    }
  }
}

test('review scenario waits for recording, completion, and cleanup through public session commands', async () => {
  const testHarness = createDependencies()
  const driver = new E2eScenarioDriver(configFor('known-review'), testHarness.dependencies)

  await driver.run()
  assert.equal(testHarness.getStarts(), 1)
  assert.deepEqual(testHarness.events, ['cleanup-complete', 'scenario-complete'])
})

test('recovery and consecutive scenarios use only the same normal stop/cancel lifecycle', async () => {
  const recoveryHarness = createDependencies(true)
  const recoveryConfig = configFor('silence-recovery')
  recoveryConfig.durationMilliseconds = 1000
  await new E2eScenarioDriver(recoveryConfig, recoveryHarness.dependencies).run()
  assert.equal(recoveryHarness.getStarts(), 1)
  assert.deepEqual(recoveryHarness.getSleeps(), [1200])
  assert.equal(recoveryHarness.events.at(-1), 'scenario-complete')

  const consecutiveHarness = createDependencies()
  await new E2eScenarioDriver(configFor('two-consecutive'), consecutiveHarness.dependencies).run()
  assert.equal(consecutiveHarness.getStarts(), 2)
  assert.equal(consecutiveHarness.events.filter((event) => event === 'cleanup-complete').length, 2)
})

test('manual scenario starts fixture capture and leaves stop/review/insert to Computer Use', async () => {
  const testHarness = createDependencies()
  const driver = new E2eScenarioDriver(configFor('manual'), testHarness.dependencies)
  driver.start()
  await Promise.resolve()
  await Promise.resolve()

  assert.equal(testHarness.getStarts(), 1)
  assert.deepEqual(testHarness.events, [])
  assert.deepEqual(testHarness.getExits(), [])
})
