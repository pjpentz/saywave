import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SecureStorageService,
  type KeychainPort
} from '../src/main/services/SecureStorageService.ts'

const sentinel = 'phase-zero-sentinel-secret'

const createKeychain = (): { keychain: KeychainPort; values: Map<string, string> } => {
  const values = new Map<string, string>()
  return {
    values,
    keychain: {
      async setPassword(service, account, password) {
        values.set(`${service}:${account}`, password)
      },
      async getPassword(service, account) {
        return values.get(`${service}:${account}`) ?? null
      },
      async deletePassword(service, account) {
        return values.delete(`${service}:${account}`)
      }
    }
  }
}

test('secure storage saves, overwrites, reports missing, and isolates account names', async () => {
  const { keychain, values } = createKeychain()
  const storage = new SecureStorageService(keychain)
  await storage.saveSecret('apiKey_openai', sentinel)
  await storage.saveSecret('apiKey_secondary', 'secondary-secret')
  assert.equal(await storage.getSecret('apiKey_openai'), sentinel)
  assert.equal(await storage.getSecret('apiKey_missing'), null)
  await storage.saveSecret('apiKey_openai', 'replacement')
  assert.equal(await storage.getSecret('apiKey_openai'), 'replacement')
  assert.equal(await storage.deleteSecret('apiKey_openai'), true)
  assert.equal(await storage.deleteSecret('apiKey_openai'), false)
  assert.equal(values.get('saywave:apiKey_secondary'), 'secondary-secret')
})

test('secure-storage failures expose useful errors without serializing the supplied secret', async () => {
  const errors: unknown[][] = []
  const originalError = console.error
  console.error = (...args: unknown[]): void => {
    errors.push(args)
  }
  try {
    const storage = new SecureStorageService({
      async setPassword() {
        throw new Error('keychain unavailable')
      },
      async getPassword() {
        throw new Error('keychain unavailable')
      },
      async deletePassword() {
        throw new Error('keychain unavailable')
      }
    })
    await assert.rejects(storage.saveSecret('apiKey_openai', sentinel), /Unable to save/)
    await assert.rejects(storage.getSecret('apiKey_openai'), /Unable to access/)
    await assert.rejects(storage.deleteSecret('apiKey_openai'), /Unable to delete/)
  } finally {
    console.error = originalError
  }
  assert.equal(JSON.stringify(errors).includes(sentinel), false)
})

test('a secret-read scope coalesces concurrent reads and releases its copy afterward', async () => {
  let reads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      reads += 1
      return sentinel
    },
    async deletePassword() {
      return false
    }
  })

  await storage.withSecretReadScope(async () => {
    assert.deepEqual(
      await Promise.all([storage.getSecret('apiKey_openai'), storage.getSecret('apiKey_openai')]),
      [sentinel, sentinel]
    )
    assert.equal(await storage.getSecret('apiKey_openai'), sentinel)
    assert.equal(reads, 1)
  })

  assert.equal(await storage.getSecret('apiKey_openai'), sentinel)
  assert.equal(reads, 2)
})

test('scoped save and delete operations immediately replace the leased value', async () => {
  const { keychain, values } = createKeychain()
  values.set('saywave:apiKey_openai', 'original')
  let reads = 0
  const storage = new SecureStorageService({
    ...keychain,
    async getPassword(service, account) {
      reads += 1
      return keychain.getPassword(service, account)
    }
  })

  await storage.withSecretReadScope(async () => {
    assert.equal(await storage.getSecret('apiKey_openai'), 'original')
    await storage.saveSecret('apiKey_openai', 'replacement')
    assert.equal(await storage.getSecret('apiKey_openai'), 'replacement')
    assert.equal(await storage.deleteSecret('apiKey_openai'), true)
    assert.equal(await storage.getSecret('apiKey_openai'), null)
    assert.equal(reads, 1)
  })
  assert.equal(values.has('saywave:apiKey_openai'), false)
})

test('failed scoped reads remain retryable and never become cached', async () => {
  let reads = 0
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      reads += 1
      if (reads === 1) throw new Error('temporarily unavailable')
      return sentinel
    },
    async deletePassword() {
      return false
    }
  })

  await storage.withSecretReadScope(async () => {
    await assert.rejects(storage.getSecret('apiKey_openai'), /Unable to access/)
    assert.equal(await storage.getSecret('apiKey_openai'), sentinel)
  })
  assert.equal(reads, 2)
})

test('cross-context save and delete invalidate active and pending secret leases', async () => {
  const values = new Map([['saywave:apiKey_openai', 'original']])
  let reads = 0
  let signalFirstReadStarted: () => void = () => undefined
  let releaseFirstRead: () => void = () => undefined
  const firstReadStarted = new Promise<void>((resolve) => {
    signalFirstReadStarted = resolve
  })
  const firstReadGate = new Promise<void>((resolve) => {
    releaseFirstRead = resolve
  })
  const storage = new SecureStorageService({
    async setPassword(service, account, password) {
      values.set(`${service}:${account}`, password)
    },
    async getPassword(service, account) {
      reads += 1
      const valueAtStart = values.get(`${service}:${account}`) ?? null
      if (reads === 1) {
        signalFirstReadStarted()
        await firstReadGate
      }
      return valueAtStart
    },
    async deletePassword(service, account) {
      return values.delete(`${service}:${account}`)
    }
  })

  const pendingScopedRead = storage.withSecretReadScope(() => storage.getSecret('apiKey_openai'))
  await firstReadStarted
  await storage.saveSecret('apiKey_openai', 'replacement')
  releaseFirstRead()
  assert.equal(await pendingScopedRead, 'replacement')
  assert.equal(reads, 2)

  let signalLeaseReady: () => void = () => undefined
  let resumeLease: () => void = () => undefined
  const leaseReady = new Promise<void>((resolve) => {
    signalLeaseReady = resolve
  })
  const leaseGate = new Promise<void>((resolve) => {
    resumeLease = resolve
  })
  const activeLease = storage.withSecretReadScope(async () => {
    assert.equal(await storage.getSecret('apiKey_openai'), 'replacement')
    signalLeaseReady()
    await leaseGate
    return storage.getSecret('apiKey_openai')
  })
  await leaseReady
  assert.equal(await storage.deleteSecret('apiKey_openai'), true)
  resumeLease()
  assert.equal(await activeLease, null)
  assert.equal(reads, 4)
})
