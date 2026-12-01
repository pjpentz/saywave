import type { KeychainPort } from '../services/SecureStorageService'

/** In-memory secret store used only by a validated fixture-audio launch. */
export class E2eKeychainPort implements KeychainPort {
  private readonly secrets = new Map<string, string>()

  public async setPassword(service: string, account: string, password: string): Promise<void> {
    this.secrets.set(`${service}:${account}`, password)
  }

  public async getPassword(service: string, account: string): Promise<string | null> {
    return this.secrets.get(`${service}:${account}`) ?? null
  }

  public async deletePassword(service: string, account: string): Promise<boolean> {
    return this.secrets.delete(`${service}:${account}`)
  }
}
