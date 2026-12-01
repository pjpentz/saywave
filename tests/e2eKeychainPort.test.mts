import assert from 'node:assert/strict'
import test from 'node:test'

import { E2eKeychainPort } from '../src/main/testing/E2eKeychainPort.ts'

test('fixture keychain is empty, in-memory, and namespaced', async () => {
  const keychain = new E2eKeychainPort()

  assert.equal(await keychain.getPassword('saywave', 'openai'), null)
  await keychain.setPassword('saywave', 'openai', 'fixture-only-secret')
  assert.equal(await keychain.getPassword('other', 'openai'), null)
  assert.equal(await keychain.getPassword('saywave', 'openai'), 'fixture-only-secret')
  assert.equal(await keychain.deletePassword('saywave', 'openai'), true)
  assert.equal(await keychain.getPassword('saywave', 'openai'), null)
})
