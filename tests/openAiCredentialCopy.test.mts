import assert from 'node:assert/strict'
import test from 'node:test'

import { hasApiKeyShape } from '../src/common/rendererPayloadValidation.ts'
import type { OpenAiValidationErrorCode } from '../src/common/types/onboarding.ts'
import { OPENAI_VALIDATION_FAILURES } from '../src/main/features/settings/AiProviderManager.ts'

const CODES: OpenAiValidationErrorCode[] = [
  'INVALID_KEY',
  'NO_NETWORK',
  'BILLING_ERROR',
  'TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'KEYCHAIN_SAVE_FAILED'
]

const syntheticKeyPrefix = ['s', 'k'].join('')
const syntheticKey = (suffix: string): string => `${syntheticKeyPrefix}-${suffix}`

test('the credential taxonomy is finite and each code carries exactly one sentence', () => {
  assert.deepEqual(Object.keys(OPENAI_VALIDATION_FAILURES).sort(), [...CODES].sort())

  const sentences = new Set<string>()
  for (const code of CODES) {
    const failure = OPENAI_VALIDATION_FAILURES[code]
    assert.ok(failure.message.trim().length > 0, `${code} needs a sentence`)
    assert.equal(sentences.has(failure.message), false, `${code} repeats another sentence`)
    sentences.add(failure.message)
  }

  // The rejection sentence names what the user can actually check.
  assert.match(OPENAI_VALIDATION_FAILURES.INVALID_KEY.message, /stray space|extra character/)
  assert.equal(OPENAI_VALIDATION_FAILURES.INVALID_KEY.selectField, true)
  // PROVIDER_UNAVAILABLE now means only what it says, so it must not blame the key.
  assert.doesNotMatch(OPENAI_VALIDATION_FAILURES.PROVIDER_UNAVAILABLE.message, /key/i)
})

test('the key shape check accepts printable keys and rejects what no header can carry', () => {
  for (const usable of [syntheticKey('proj-Abc123_-xyz'), syntheticKey('a'.repeat(200)), '!~']) {
    assert.equal(hasApiKeyShape(usable), true)
  }
  for (const unusable of [
    '',
    ' ',
    syntheticKey('ab cd'),
    syntheticKey('ab\u201Ccd'),
    syntheticKey('caf\u00E9'),
    syntheticKey('ab\u00A0cd'),
    syntheticKey('ab\tcd'),
    syntheticKey('ab\ncd'),
    syntheticKey('ab\u0000cd'),
    syntheticKey('a'.repeat(1_100)),
    null,
    undefined,
    42
  ]) {
    assert.equal(hasApiKeyShape(unusable), false)
  }
})
