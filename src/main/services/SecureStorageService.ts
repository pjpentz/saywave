import { AsyncLocalStorage } from 'node:async_hooks'

import * as keytar from 'keytar'
import { SafeLogger } from './SafeLogger'

export interface KeychainPort {
  setPassword(service: string, account: string, password: string): Promise<void>
  getPassword(service: string, account: string): Promise<string | null>
  deletePassword(service: string, account: string): Promise<boolean>
}

const SAYWAVE_KEYCHAIN_SERVICE = 'saywave'

interface ScopedSecretRead {
  generation: number
  promise: Promise<string | null>
}

/**
 * Service for securely storing and retrieving sensitive data like API keys
 * using the system's keychain (via keytar)
 */
export class SecureStorageService {
  private readonly SERVICE_NAME = SAYWAVE_KEYCHAIN_SERVICE
  private readonly logger = new SafeLogger('SecureStorage')
  private readonly secretReadScope = new AsyncLocalStorage<Map<string, ScopedSecretRead>>()
  private readonly secretGenerations = new Map<string, number>()

  constructor(private readonly keychain: KeychainPort = keytar) {}

  /**
   * Shares each secret read only within one explicit cloud workflow. The scope disappears when
   * the operation settles, avoiding both duplicate Keychain prompts and a process-lifetime copy.
   */
  async withSecretReadScope<T>(operation: () => Promise<T>): Promise<T> {
    if (this.secretReadScope.getStore()) return operation()
    return this.secretReadScope.run(new Map(), operation)
  }

  /**
   * Save a secret value securely
   * @param key The identifier for the secret
   * @param value The secret value to store
   */
  async saveSecret(key: string, value: string): Promise<void> {
    try {
      await this.keychain.setPassword(this.SERVICE_NAME, key, value)
      const generation = this.advanceSecretGeneration(key)
      this.secretReadScope.getStore()?.set(key, {
        generation,
        promise: Promise.resolve(value)
      })
      this.logger.info('secret-saved')
    } catch {
      this.logger.error('save-failed')
      throw new Error('Unable to save the API key securely')
    }
  }

  /**
   * Retrieve a secret value
   * @param key The identifier for the secret
   * @returns The secret value or null if not found
   */
  async getSecret(key: string): Promise<string | null> {
    const scope = this.secretReadScope.getStore()
    if (!scope) return this.readSecret(key)

    while (true) {
      const generation = this.getSecretGeneration(key)
      let scopedRead = scope.get(key)
      if (!scopedRead || scopedRead.generation !== generation) {
        scopedRead = { generation, promise: this.readSecret(key) }
        scope.set(key, scopedRead)
      }

      try {
        const value = await scopedRead.promise
        if (this.getSecretGeneration(key) === generation) return value
        if (scope.get(key) === scopedRead) scope.delete(key)
      } catch (error) {
        // A transient denial or Keychain failure must remain retryable within the operation.
        if (scope.get(key) === scopedRead) scope.delete(key)
        throw error
      }
    }
  }

  /**
   * Delete a secret value
   * @param key The identifier for the secret to delete
   * @returns true if the secret was deleted, false if it didn't exist
   */
  async deleteSecret(key: string): Promise<boolean> {
    try {
      const deleted = await this.keychain.deletePassword(this.SERVICE_NAME, key)
      const generation = this.advanceSecretGeneration(key)
      this.secretReadScope.getStore()?.set(key, {
        generation,
        promise: Promise.resolve(null)
      })
      return deleted
    } catch {
      this.logger.error('delete-failed')
      throw new Error('Unable to delete the saved API key')
    }
  }

  private async readSecret(key: string): Promise<string | null> {
    try {
      return await this.keychain.getPassword(this.SERVICE_NAME, key)
    } catch {
      this.logger.error('read-failed')
      throw new Error('Unable to access secure API-key storage')
    }
  }

  private getSecretGeneration(key: string): number {
    return this.secretGenerations.get(key) ?? 0
  }

  private advanceSecretGeneration(key: string): number {
    const generation = this.getSecretGeneration(key) + 1
    this.secretGenerations.set(key, generation)
    return generation
  }
}
