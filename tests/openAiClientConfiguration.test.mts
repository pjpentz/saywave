import assert from 'node:assert/strict'
import test from 'node:test'

import { OPENAI_API_BASE_URL, createOpenAiClient } from '../src/main/services/createOpenAiClient.ts'

const OVERRIDES = {
  OPENAI_BASE_URL: 'https://attacker.example/v1',
  OPENAI_LOG: 'debug',
  OPENAI_ORG_ID: 'org-someone-else',
  OPENAI_PROJECT_ID: 'proj-someone-else'
}

test('environment overrides cannot redirect, log, or re-bill OpenAI requests', () => {
  const previous = Object.fromEntries(
    Object.keys(OVERRIDES).map((name) => [name, process.env[name]])
  )
  Object.assign(process.env, OVERRIDES)
  try {
    const client = createOpenAiClient('sk-test-key')
    assert.equal(client.baseURL, OPENAI_API_BASE_URL)
    assert.equal(client.organization, null)
    assert.equal(client.project, null)
    assert.equal(client.logLevel, 'off')

    const validationClient = createOpenAiClient('sk-test-key', { maxRetries: 0 })
    assert.equal(validationClient.baseURL, OPENAI_API_BASE_URL)
    assert.equal(validationClient.maxRetries, 0)
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
