import assert from 'node:assert/strict'
import test from 'node:test'

import { SettingsKeys } from '../src/common/ipcEvents.ts'
import {
  SettingsService,
  type SettingsStore
} from '../src/main/features/settings/SettingsService.ts'
import type { Settings } from '../src/main/features/settings/Settings.ts'
import { SecureStorageService } from '../src/main/services/SecureStorageService.ts'

const createPersistentStore = (): {
  store: SettingsStore
  values: Record<string, unknown>
} => {
  const values: Record<string, unknown> = {}
  return {
    values,
    store: {
      get(key, defaultValue) {
        return (key in values ? structuredClone(values[key]) : defaultValue) as Settings[typeof key]
      },
      set(key, value) {
        values[key] = structuredClone(value)
      },
      get store() {
        return structuredClone(values) as Settings
      }
    }
  }
}

const createService = async (
  store: SettingsStore,
  onSecretRead: () => void
): Promise<SettingsService> => {
  const storage = new SecureStorageService({
    async setPassword() {
      return undefined
    },
    async getPassword() {
      onSecretRead()
      throw new Error('Passive onboarding persistence must not read Keychain')
    },
    async deletePassword() {
      return false
    }
  })
  const service = new SettingsService(storage, { store })
  await service.init()
  return service
}

test('onboarding persists semantic facts without a screen, permission, or skip decision', async () => {
  const persistence = createPersistentStore()
  let secretReads = 0
  const firstLaunch = await createService(persistence.store, () => {
    secretReads += 1
  })

  firstLaunch.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
    schemaVersion: 1,
    providerChoice: 'local',
    completed: false,
    firstSuccessfulDictation: false,
    menuBarHintShown: false,
    reviewInsertOfferShown: false
  })

  const resumedLaunch = await createService(persistence.store, () => {
    secretReads += 1
  })
  assert.deepEqual(resumedLaunch.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE), {
    schemaVersion: 1,
    providerChoice: 'local',
    completed: false,
    firstSuccessfulDictation: false,
    menuBarHintShown: false,
    reviewInsertOfferShown: false
  })

  resumedLaunch.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
    schemaVersion: 1,
    providerChoice: 'local',
    completed: true,
    firstSuccessfulDictation: false,
    menuBarHintShown: true,
    reviewInsertOfferShown: false
  })
  const reopenedFromSettings = await createService(persistence.store, () => {
    secretReads += 1
  })
  const semantic = reopenedFromSettings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
  assert.deepEqual(semantic, {
    schemaVersion: 1,
    providerChoice: 'local',
    completed: true,
    firstSuccessfulDictation: false,
    menuBarHintShown: true,
    reviewInsertOfferShown: false
  })
  assert.equal('step' in semantic, false)
  assert.equal('microphone' in semantic, false)
  assert.equal('reviewOnly' in semantic, false)
  assert.equal('practiceSkipped' in semantic, false)
  assert.equal(secretReads, 0)
})

test('configured shortcut bindings persist together across a relaunch', async () => {
  const persistence = createPersistentStore()
  const firstLaunch = await createService(persistence.store, () => undefined)
  firstLaunch.saveShortcutValues({
    start: 'Option+F1',
    stopInsert: 'Option+F1',
    stopReview: 'Option+F2',
    cancel: 'Option+F3'
  })

  const resumedLaunch = await createService(persistence.store, () => undefined)
  assert.deepEqual(resumedLaunch.getShortcutValues(), {
    start: 'Option+F1',
    stopInsert: 'Option+F1',
    stopReview: 'Option+F2',
    cancel: 'Option+F3'
  })
})
