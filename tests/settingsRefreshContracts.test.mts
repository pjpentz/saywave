import assert from 'node:assert/strict'
import test from 'node:test'
import { ipcMain } from 'electron'

import { IpcChannels } from '../src/common/ipcEvents.ts'
import { MicrophoneDeviceIpcHandlers } from '../src/main/features/readiness/MicrophoneDeviceIpcHandlers.ts'
import { SettingsOpenAiCredentialIpcHandlers } from '../src/main/features/settings/SettingsOpenAiCredentialIpcHandlers.ts'
import { SettingsShortcutIpcHandlers } from '../src/main/features/settings/SettingsShortcutIpcHandlers.ts'
import { SettingsModelIpcHandlers } from '../src/main/features/transcription/SettingsModelIpcHandlers.ts'

interface NodeTestIpcMain {
  __handlers: Map<string, unknown>
  __reset(): void
}

const testIpcMain = ipcMain as unknown as NodeTestIpcMain

test('default microphone names use a structured full-app-only IPC response', () => {
  testIpcMain.__reset()
  let reads = 0
  let reject = false
  const handlers = new MicrophoneDeviceIpcHandlers(
    {
      getDefaultMicrophoneName: () => {
        reads += 1
        return '  Studio Display Microphone  '
      }
    },
    {
      assertTrustedFullAppRenderer: () => {
        if (reject) throw new Error('Unauthorized renderer')
      }
    } as never
  )
  handlers.register()
  const getName = testIpcMain.__handlers.get(IpcChannels.GET_DEFAULT_MICROPHONE_NAME) as (
    event: unknown
  ) => unknown

  assert.deepEqual(getName({}), { status: 'success', name: 'Studio Display Microphone' })
  assert.equal(reads, 1)

  reject = true
  assert.throws(() => getName({}), /Unauthorized renderer/)
  assert.equal(reads, 1, 'an unauthorized sender must not reach the native name reader')
  handlers.dispose()
})

test('unauthorized Settings senders cannot reach shortcut, model, or credential services', async () => {
  testIpcMain.__reset()
  let serviceCalls = 0
  const rejectWindow = {
    assertTrustedFullAppRenderer: () => {
      throw new Error('Unauthorized renderer')
    },
    // The overlay may read the snapshot, but an untrusted sender still cannot.
    assertTrustedFullAppOrOverlayRenderer: () => {
      throw new Error('Unauthorized renderer')
    },
    getFullAppWindow: () => null,
    getOverlayWindow: () => null
  }
  const shortcuts = new SettingsShortcutIpcHandlers(
    {
      onHotkeyProbeChanged: () => () => undefined,
      getShortcutSnapshot: () => {
        serviceCalls += 1
        return {}
      },
      updateShortcut: () => {
        serviceCalls += 1
        return {}
      },
      resetShortcuts: () => {
        serviceCalls += 1
        return {}
      },
      suspendShortcutsForCapture: () => {
        serviceCalls += 1
        return {}
      },
      resumeShortcutsAfterCapture: () => {
        serviceCalls += 1
        return {}
      }
    } as never,
    rejectWindow as never
  )
  const models = new SettingsModelIpcHandlers(
    {
      on: () => undefined,
      off: () => undefined,
      getSnapshot: async () => {
        serviceCalls += 1
        return {}
      },
      reconcileUnavailableSelection: async () => {
        serviceCalls += 1
        return {}
      },
      start: async () => {
        serviceCalls += 1
        return {}
      }
    } as never,
    rejectWindow as never
  )
  const credentials = new SettingsOpenAiCredentialIpcHandlers(
    {
      getSnapshot: () => {
        serviceCalls += 1
        return {}
      },
      validateAndSave: async () => {
        serviceCalls += 1
        return {}
      },
      delete: async () => {
        serviceCalls += 1
        return {}
      }
    } as never,
    rejectWindow as never,
    () => {
      serviceCalls += 1
    }
  )
  shortcuts.register()
  models.register()
  credentials.register()

  const getShortcuts = testIpcMain.__handlers.get(IpcChannels.GET_SETTINGS_SHORTCUTS) as (
    event: unknown
  ) => unknown
  const suspendShortcuts = testIpcMain.__handlers.get(
    IpcChannels.SUSPEND_SHORTCUTS_FOR_CAPTURE
  ) as (event: unknown) => unknown
  const resumeShortcuts = testIpcMain.__handlers.get(
    IpcChannels.RESUME_SHORTCUTS_AFTER_CAPTURE
  ) as (event: unknown, token: unknown) => unknown
  const startModel = testIpcMain.__handlers.get(IpcChannels.START_SETTINGS_MODEL_INSTALL) as (
    event: unknown,
    modelId: unknown
  ) => Promise<unknown>
  const saveKey = testIpcMain.__handlers.get(IpcChannels.VALIDATE_SAVE_SETTINGS_OPENAI_KEY) as (
    event: unknown,
    key: unknown
  ) => Promise<unknown>

  assert.throws(() => getShortcuts({}), /Unauthorized renderer/)
  assert.throws(() => suspendShortcuts({}), /Unauthorized renderer/)
  assert.throws(() => resumeShortcuts({}, 1), /Unauthorized renderer/)
  await assert.rejects(startModel({}, 'base.en'), /Unauthorized renderer/)
  await assert.rejects(saveKey({}, 'sk-test'), /Unauthorized renderer/)
  assert.equal(serviceCalls, 0)

  credentials.dispose()
  models.dispose()
  shortcuts.dispose()
})

test('an overlay sender may read the shortcut snapshot but cannot mutate any binding', async () => {
  // A source-regex test once asserted the overlay *called* this channel and
  // passed for months while the call was rejected at runtime. This drives the
  // handlers with a sender that satisfies the widened read guard and fails the
  // full-app guard - an overlay - and checks what actually happens.
  let snapshotReads = 0
  let mutations = 0
  const overlaySenderWindow = {
    assertTrustedFullAppOrOverlayRenderer: () => undefined,
    assertTrustedFullAppRenderer: () => {
      throw new Error('Unauthorized renderer')
    },
    getFullAppWindow: () => null,
    getOverlayWindow: () => null
  }
  const handlers = new SettingsShortcutIpcHandlers(
    {
      onHotkeyProbeChanged: () => () => undefined,
      getShortcutSnapshot: () => {
        snapshotReads += 1
        return { phase: 'idle', bindings: [], startUsable: true }
      },
      updateShortcut: () => {
        mutations += 1
        return {}
      },
      resetShortcuts: () => {
        mutations += 1
        return {}
      },
      suspendShortcutsForCapture: () => {
        mutations += 1
        return {}
      },
      resumeShortcutsAfterCapture: () => {
        mutations += 1
        return {}
      }
    } as never,
    overlaySenderWindow as never
  )
  handlers.register()

  const invoke = (channel: string): unknown =>
    (testIpcMain.__handlers.get(channel) as (event: unknown, ...args: unknown[]) => unknown)(
      {},
      'start',
      'Option+Space'
    )

  assert.deepEqual(invoke(IpcChannels.GET_SETTINGS_SHORTCUTS), {
    phase: 'idle',
    bindings: [],
    startUsable: true
  })
  assert.equal(snapshotReads, 1, 'the overlay read must reach the service')

  for (const channel of [
    IpcChannels.UPDATE_SETTINGS_SHORTCUT,
    IpcChannels.RESET_SETTINGS_SHORTCUTS,
    IpcChannels.SUSPEND_SHORTCUTS_FOR_CAPTURE,
    IpcChannels.RESUME_SHORTCUTS_AFTER_CAPTURE
  ]) {
    assert.throws(() => invoke(channel), /Unauthorized renderer/, `${channel} must stay full-app`)
  }
  assert.equal(mutations, 0, 'no mutation may run for an overlay sender')

  handlers.dispose()
})

test('the shortcut snapshot reaches both readers, so a rebind updates the overlay pill', () => {
  const sent: Array<{ window: string; channel: string }> = []
  const windowFor = (name: string): unknown => ({
    isDestroyed: () => false,
    webContents: {
      send: (channel: string) => sent.push({ window: name, channel })
    }
  })
  let publish: ((snapshot: unknown) => void) | undefined
  const handlers = new SettingsShortcutIpcHandlers(
    {
      onHotkeyProbeChanged: (listener: (snapshot: unknown) => void) => {
        publish = listener
        return () => undefined
      },
      getShortcutSnapshot: () => ({})
    } as never,
    {
      assertTrustedFullAppRenderer: () => undefined,
      assertTrustedFullAppOrOverlayRenderer: () => undefined,
      getFullAppWindow: () => windowFor('full-app'),
      getOverlayWindow: () => windowFor('overlay')
    } as never
  )
  handlers.register()
  assert.ok(publish, 'registering must subscribe to the probe')
  publish?.({})

  assert.deepEqual(
    sent.map((entry) => entry.window).sort(),
    ['full-app', 'overlay'],
    'both the Settings window and the recording overlay must receive the snapshot'
  )
  for (const entry of sent) {
    assert.equal(entry.channel, IpcChannels.SETTINGS_SHORTCUTS_CHANGED)
  }
  handlers.dispose()
})
