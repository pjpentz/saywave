import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isApiKeyPayload,
  isBoundedIdentifier,
  isHistoryText,
  isImprovementInstructions,
  isImprovementText,
  isNullableBoundedIdentifier,
  isPromptPayload,
  isSaneOverlayRect,
  MAX_APP_NAME_LENGTH,
  MAX_API_KEY_LENGTH,
  MAX_HISTORY_TEXT_LENGTH,
  MAX_IMPROVEMENT_INSTRUCTIONS_LENGTH,
  MAX_IMPROVEMENT_TEXT_LENGTH,
  MAX_SESSION_MESSAGE_LENGTH
} from '../src/common/rendererPayloadValidation.ts'
import { isSessionMessagePayload } from '../src/common/types/transcriptionSession.ts'

test('renderer-controlled identifiers, prompts, and model-adjacent strings are bounded', () => {
  assert.equal(isBoundedIdentifier('prompt-id'), true)
  assert.equal(isBoundedIdentifier(''), false)
  assert.equal(isBoundedIdentifier('bad\u0000id'), false)
  assert.equal(isNullableBoundedIdentifier(null), true)
  assert.equal(isNullableBoundedIdentifier(''), false)
  assert.equal(
    isPromptPayload({
      id: 'custom',
      name: 'Custom',
      text: 'Keep exact terms.',
      applyAutomatically: false,
      appBundleIds: ['com.example.Editor'],
      appNames: { 'com.example.Editor': 'Editor' }
    }),
    true
  )
  assert.equal(
    isPromptPayload({
      id: 'custom',
      name: 'Custom',
      text: 'x'.repeat(20_001),
      applyAutomatically: false
    }),
    false
  )
})

test('a prompt stored before app display names existed still validates', () => {
  assert.equal(
    isPromptPayload({
      id: 'legacy',
      name: 'Legacy',
      text: 'Keep exact terms.',
      applyAutomatically: true,
      appBundleIds: ['com.example.Editor']
    }),
    true
  )
})

test('stored app display names are bounded and reject malformed renderer records', () => {
  const withAppNames = (appNames: unknown): unknown => ({
    id: 'custom',
    name: 'Custom',
    text: 'Keep exact terms.',
    applyAutomatically: false,
    appBundleIds: ['com.example.Editor'],
    appNames
  })

  assert.equal(isPromptPayload(withAppNames({})), true)
  assert.equal(isPromptPayload(withAppNames(['Editor'])), false)
  assert.equal(isPromptPayload(withAppNames('Editor')), false)
  assert.equal(isPromptPayload(withAppNames({ 'com.example.Editor': 42 })), false)
  assert.equal(isPromptPayload(withAppNames({ 'com.example.Editor': '' })), false)
  assert.equal(isPromptPayload(withAppNames({ '': 'Editor' })), false)
  assert.equal(
    isPromptPayload(withAppNames({ 'com.example.Editor': 'e'.repeat(MAX_APP_NAME_LENGTH + 1) })),
    false
  )
  assert.equal(isPromptPayload(withAppNames(JSON.parse('{"__proto__": "Evil"}'))), false)

  const tooManyNames = Object.fromEntries(
    Array.from({ length: 65 }, (_unused, index) => [`com.example.App${index}`, `App ${index}`])
  )
  assert.equal(isPromptPayload(withAppNames(tooManyNames)), false)
})

test('API and editor text payloads reject oversized and malformed renderer input', () => {
  assert.equal(isApiKeyPayload('key'), true)
  assert.equal(isApiKeyPayload(' '.repeat(4)), false)
  assert.equal(isApiKeyPayload('k'.repeat(MAX_API_KEY_LENGTH + 1)), false)
  assert.equal(isImprovementText('x'.repeat(MAX_IMPROVEMENT_TEXT_LENGTH + 1)), false)
  assert.equal(
    isImprovementInstructions('x'.repeat(MAX_IMPROVEMENT_INSTRUCTIONS_LENGTH + 1)),
    false
  )
  assert.equal(isHistoryText('x'.repeat(MAX_HISTORY_TEXT_LENGTH + 1)), false)
})

test('session messages and overlay geometry reject implausible renderer values', () => {
  assert.equal(isSaneOverlayRect({ x: 10, y: 10, width: 100, height: 100 }), true)
  assert.equal(isSaneOverlayRect({ x: 100_001, y: 10, width: 100, height: 100 }), false)
  assert.equal(isSaneOverlayRect({ x: 10, y: 10, width: 10_001, height: 100 }), false)
  assert.equal(
    isSessionMessagePayload({
      sessionId: 'session',
      level: 'error',
      text: 'x'.repeat(MAX_SESSION_MESSAGE_LENGTH + 1)
    }),
    false
  )
})
