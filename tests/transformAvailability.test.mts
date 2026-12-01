import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getTransformCapability,
  isTransformCapabilityAvailable
} from '../src/renderer/views/TranscriptionWindowV2/transformAvailability.ts'

test('Transform capability fails closed unless OpenAI is configured', () => {
  const unavailable = getTransformCapability('not-configured')
  assert.deepEqual(unavailable, { openAiConfigured: false })
  assert.equal(isTransformCapabilityAvailable(unavailable), false)

  const openAiOnly = getTransformCapability('configured')
  assert.equal(openAiOnly.openAiConfigured, true)
  assert.equal(isTransformCapabilityAvailable(openAiOnly), true)
})
