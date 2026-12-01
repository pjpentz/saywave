import assert from 'node:assert/strict'
import test from 'node:test'

import { SettingsKeys } from '../src/common/ipcEvents.ts'
import {
  isStartShortcutBlocked,
  type ShortcutBindingSnapshot,
  type ShortcutSnapshot
} from '../src/common/types/shortcuts.ts'
import { TranscriptionSessionService } from '../src/main/features/transcription/TranscriptionSessionService.ts'
import {
  HotkeyService,
  type GlobalShortcutPort,
  type HotkeyTimerPort
} from '../src/main/services/HotkeyService.ts'

interface HotkeyHarness {
  service: HotkeyService
  sessionService: TranscriptionSessionService
  callbacks: Map<string, () => void>
  registered: string[]
  unregistered: string[]
  timeouts: Array<() => void>
  starts: unknown[][]
  stops: string[]
  preparedCaptures: string[]
  discardedCaptures: string[]
  readonly cancellations: number
  readonly activeAppLookups: number
  settings: Record<string, string>
}

const createHarness = (
  options: {
    activeApp?: Promise<{ appName: string; bundleId: string } | null>
    conflicts?: string[]
    overlayAcceptsStart?: boolean
    failSave?: boolean
    settings?: Partial<Record<string, string>>
    timingNow?: () => number
  } = {}
): HotkeyHarness => {
  const callbacks = new Map<string, () => void>()
  const registered: string[] = []
  const unregistered: string[] = []
  const timeouts: Array<() => void> = []
  const starts: unknown[][] = []
  const stops: string[] = []
  const preparedCaptures: string[] = []
  const discardedCaptures: string[] = []
  let cancellations = 0
  let activeAppLookups = 0
  const settings = {
    [SettingsKeys.HOTKEY_START]: 'Option+Space',
    [SettingsKeys.HOTKEY_STOP_INSERT]: 'Option+Space',
    [SettingsKeys.HOTKEY_STOP_EDIT]: 'Shift+Space',
    [SettingsKeys.HOTKEY_CANCEL]: 'Escape',
    ...options.settings
  }
  const shortcuts: GlobalShortcutPort = {
    register(accelerator, callback) {
      registered.push(accelerator)
      if (options.conflicts?.includes(accelerator) || callbacks.has(accelerator)) return false
      callbacks.set(accelerator, callback)
      return true
    },
    unregister(accelerator) {
      unregistered.push(accelerator)
      callbacks.delete(accelerator)
    }
  }
  const timer: HotkeyTimerPort = {
    setTimeout(callback) {
      timeouts.push(callback)
      return callback as never
    },
    clearTimeout(): void {
      // The fake retains callbacks so a test can deterministically fire one.
    }
  }
  const sessionService = new TranscriptionSessionService()
  const service = new HotkeyService(
    { isEditorWindowFocusedAndVisible: () => false } as never,
    {
      getShortcutValues: () => ({
        start: settings[SettingsKeys.HOTKEY_START],
        stopInsert: settings[SettingsKeys.HOTKEY_STOP_INSERT],
        stopReview: settings[SettingsKeys.HOTKEY_STOP_EDIT],
        cancel: settings[SettingsKeys.HOTKEY_CANCEL]
      }),
      saveShortcutValues: (values: {
        start: string
        stopInsert: string
        stopReview: string
        cancel: string
      }) => {
        if (options.failSave) throw new Error('fake persistence failure')
        settings[SettingsKeys.HOTKEY_START] = values.start
        settings[SettingsKeys.HOTKEY_STOP_INSERT] = values.stopInsert
        settings[SettingsKeys.HOTKEY_STOP_EDIT] = values.stopReview
        settings[SettingsKeys.HOTKEY_CANCEL] = values.cancel
      }
    } as never,
    {
      getActiveApp: () => {
        activeAppLookups += 1
        return options.activeApp ?? Promise.resolve(null)
      }
    } as never,
    {
      prepareCapture: (sessionId: string) => {
        preparedCaptures.push(sessionId)
      },
      discardPreparedCapture: (sessionId: string) => {
        discardedCaptures.push(sessionId)
      },
      requestStart: async (...args: unknown[]) => {
        starts.push(args)
        return options.overlayAcceptsStart ?? true
      },
      requestStop: (action: string) => stops.push(action),
      requestCancel: () => {
        cancellations += 1
      },
      requestCloseMenu: () => false
    } as never,
    sessionService,
    shortcuts,
    timer,
    options.timingNow
  )
  return {
    service,
    sessionService,
    callbacks,
    registered,
    unregistered,
    timeouts,
    starts,
    stops,
    preparedCaptures,
    discardedCaptures,
    get cancellations() {
      return cancellations
    },
    get activeAppLookups() {
      return activeAppLookups
    },
    settings
  }
}

const activateSession = async (subject: HotkeyHarness): Promise<string> => {
  assert.equal(await subject.service.requestStart('hotkey'), true)
  const session = subject.sessionService.getCurrent()
  assert.ok(session)
  subject.sessionService.markRecordingStarted(session.sessionId, 1)
  assert.equal(subject.service.activateRecordingScopedHotkeys(session.sessionId), true)
  return session.sessionId
}

const startBinding = (snapshot: ShortcutSnapshot): ShortcutBindingSnapshot => {
  const binding = snapshot.bindings.find((candidate) => candidate.action === 'start')
  assert.ok(binding)
  return binding
}

const suspendCapture = (subject: HotkeyHarness): number => {
  const result = subject.service.suspendShortcutsForCapture()
  assert.equal(result.status, 'suspended')
  assert.ok(result.status === 'suspended')
  return result.token
}

test('idle registers only Start and the snapshot contains all four actions', () => {
  const subject = createHarness()

  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
  assert.deepEqual(subject.service.getShortcutSnapshot(), {
    phase: 'idle',
    startUsable: true,
    bindings: [
      {
        action: 'start',
        accelerator: 'Option+Space',
        displayLabel: '⌥ Space',
        scope: 'global',
        registration: 'registered'
      },
      {
        action: 'stop-insert',
        accelerator: 'Option+Space',
        displayLabel: '⌥ Space',
        scope: 'recording',
        registration: 'inactive'
      },
      {
        action: 'stop-review',
        accelerator: 'Shift+Space',
        displayLabel: '⇧ Space',
        scope: 'recording',
        registration: 'inactive'
      },
      {
        action: 'cancel',
        accelerator: 'Escape',
        displayLabel: 'Esc',
        scope: 'recording',
        registration: 'inactive'
      }
    ]
  })
})

test('a recording swaps Start for all scoped actions, including matching Start and Stop & Insert', async () => {
  const subject = createHarness()
  await activateSession(subject)

  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space', 'Shift+Space', 'Escape'])
  assert.deepEqual(subject.unregistered, ['Option+Space'])
  assert.equal(subject.service.getShortcutSnapshot().startUsable, false)
  subject.callbacks.get('Option+Space')!()
  assert.deepEqual(subject.stops, ['insert'])
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
})

test('recording activation rolls back every scoped binding when one late registration fails', async () => {
  const subject = createHarness({ conflicts: ['Shift+Space'] })
  assert.equal(await subject.service.requestStart('hotkey'), true)
  const session = subject.sessionService.getCurrent()
  assert.ok(session)
  subject.sessionService.markRecordingStarted(session.sessionId, 1)

  assert.equal(subject.service.activateRecordingScopedHotkeys(session.sessionId), false)
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
  assert.equal(subject.service.getShortcutSnapshot().phase, 'idle')
  assert.equal(subject.service.getShortcutSnapshot().startUsable, true)
})

test('recording actions route exactly and terminal cleanup restores the current Start binding', async () => {
  const review = createHarness({ settings: { [SettingsKeys.HOTKEY_STOP_INSERT]: 'Option+F1' } })
  await activateSession(review)
  review.callbacks.get('Shift+Space')!()
  assert.deepEqual(review.stops, ['review'])
  assert.deepEqual([...review.callbacks.keys()], ['Option+Space'])

  const cancel = createHarness()
  await activateSession(cancel)
  cancel.callbacks.get('Escape')!()
  assert.equal(cancel.cancellations, 1)
  assert.deepEqual([...cancel.callbacks.keys()], ['Option+Space'])

  const external = createHarness()
  await activateSession(external)
  external.service.deactivateRecordingScopedHotkeys()
  assert.deepEqual([...external.callbacks.keys()], ['Option+Space'])
  external.service.dispose()
  assert.deepEqual([...external.callbacks.keys()], [])
})

test('stale recording callbacks cannot affect a later recording scope', async () => {
  const subject = createHarness()
  const firstSession = await activateSession(subject)
  const staleCancel = subject.callbacks.get('Escape')!
  subject.service.deactivateRecordingScopedHotkeys()
  subject.sessionService.markStartFailed(firstSession)

  const second = subject.sessionService.beginStart('tray')
  assert.ok(second.sessionId)
  subject.sessionService.markRecordingStarted(second.sessionId, 2)
  assert.equal(subject.service.activateRecordingScopedHotkeys(second.sessionId), true)
  staleCancel()

  assert.equal(subject.cancellations, 0)
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space', 'Shift+Space', 'Escape'])
})

test('shortcut mutations validate conflicts, reserved and bare values, and defer during a recording', async () => {
  const subject = createHarness()
  for (const [action, accelerator, code] of [
    ['start', 'Space', 'BARE_KEY'],
    ['start', 'Shift+Shift+Space', 'RESERVED_RECORDING_SHORTCUT'],
    ['stop-insert', 'Shift+Space', 'RESERVED_RECORDING_SHORTCUT'],
    ['cancel', 'Option+NotAKey', 'INVALID_ACCELERATOR'],
    ['cancel', 'Shift', 'SHIFT_ONLY'],
    ['stop-review', 'Option+Space', 'SHORTCUT_CONFLICT']
  ] as const) {
    const result = subject.service.updateShortcut(action, accelerator)
    assert.equal(result.status, 'error')
    assert.equal(result.code, code)
  }
  assert.equal(subject.service.updateShortcut('stop-insert', 'Option+F1').status, 'success')
  assert.equal(subject.settings[SettingsKeys.HOTKEY_STOP_INSERT], 'Option+F1')

  await activateSession(subject)
  const active = subject.service.resetShortcuts()
  assert.equal(active.status, 'error')
  assert.equal(active.code, 'ACTIVE_RECORDING')

  const legacyAlias = createHarness({
    settings: {
      [SettingsKeys.HOTKEY_START]: 'Option+Option+F8',
      [SettingsKeys.HOTKEY_STOP_INSERT]: 'Option+F8'
    }
  })
  const aliasConflict = legacyAlias.service.updateShortcut('stop-review', 'Option+F8')
  assert.equal(aliasConflict.status, 'error')
  assert.equal(aliasConflict.status === 'error' && aliasConflict.code, 'SHORTCUT_CONFLICT')
})

test('mutation registers before persistence and fully rolls back OS conflicts or failed storage', () => {
  const success = createHarness()
  assert.equal(success.service.updateShortcut('start', 'Option+F1').status, 'success')
  assert.deepEqual([...success.callbacks.keys()], ['Option+F1'])
  assert.equal(success.settings[SettingsKeys.HOTKEY_START], 'Option+F1')

  const conflict = createHarness({ conflicts: ['Option+F2'] })
  const conflictResult = conflict.service.updateShortcut('stop-review', 'Option+F2')
  assert.equal(conflictResult.status, 'error')
  assert.equal(conflictResult.code, 'REGISTRATION_CONFLICT')
  assert.equal(conflict.settings[SettingsKeys.HOTKEY_STOP_EDIT], 'Shift+Space')
  assert.deepEqual([...conflict.callbacks.keys()], ['Option+Space'])

  const failed = createHarness({ failSave: true })
  const failedResult = failed.service.updateShortcut('start', 'Option+F3')
  assert.equal(failedResult.status, 'error')
  assert.equal(failedResult.code, 'PERSISTENCE_FAILED')
  assert.equal(failed.settings[SettingsKeys.HOTKEY_START], 'Option+Space')
  assert.deepEqual([...failed.callbacks.keys()], ['Option+Space'])
})

test('reset restores all four defaults and Start onboarding rebind uses the same mutation boundary', () => {
  const subject = createHarness({
    settings: {
      [SettingsKeys.HOTKEY_START]: 'Option+F1',
      [SettingsKeys.HOTKEY_STOP_INSERT]: 'Option+F2',
      [SettingsKeys.HOTKEY_STOP_EDIT]: 'Option+F3',
      [SettingsKeys.HOTKEY_CANCEL]: 'Option+F4'
    }
  })
  const reset = subject.service.resetShortcuts()
  assert.equal(reset.status, 'success')
  assert.deepEqual(subject.settings, {
    [SettingsKeys.HOTKEY_START]: 'Option+Space',
    [SettingsKeys.HOTKEY_STOP_INSERT]: 'Option+Space',
    [SettingsKeys.HOTKEY_STOP_EDIT]: 'Shift+Space',
    [SettingsKeys.HOTKEY_CANCEL]: 'Escape'
  })

  const rebind = subject.service.rebindOnboardingStartHotkey('Option+F5')
  assert.equal(rebind.status, 'success')
  assert.equal(subject.settings[SettingsKeys.HOTKEY_START], 'Option+F5')
})

test('start preserves foreground context and active-app timeout recovery', async () => {
  const success = createHarness({
    activeApp: Promise.resolve({ appName: 'Editor', bundleId: 'com.example.Editor' })
  })
  assert.equal(await success.service.requestStart('hotkey'), true)
  assert.equal((success.starts[0]![0] as { appName: string }).appName, 'Editor')
  assert.equal(success.starts[0]![1], 'hotkey')
  assert.equal(typeof success.starts[0]![2], 'string')

  const timeout = createHarness({ activeApp: new Promise(() => undefined) })
  const pending = timeout.service.requestStart('tray')
  timeout.timeouts[0]!()
  assert.equal(await pending, true)
  assert.equal(timeout.starts[0]![0], null)
})

test('the global callback passes monotonic hotkey and foreground lookup stages to the overlay', async () => {
  const times = [100, 101, 102, 103, 163]
  const subject = createHarness({
    activeApp: Promise.resolve(null),
    timingNow: () => times.shift() ?? 163
  })

  subject.callbacks.get('Option+Space')!()
  await new Promise((resolve) => setImmediate(resolve))

  assert.deepEqual(subject.starts[0]![3], {
    hotkeyCallbackToInterceptorResolvedMs: 1,
    interceptorResolvedToSessionCreatedMs: 1,
    sessionCreatedToForegroundAppLookupStartMs: 1,
    hotkeyCallbackToForegroundAppLookupStartMs: 3,
    foregroundAppLookupMs: 60,
    foregroundAppLookupResolvedAtMs: 163
  })

  const tray = createHarness()
  assert.equal(await tray.service.requestStart('tray'), true)
  assert.equal(tray.starts[0]![3], undefined)
})

test('the global callback begins the start and the foreground lookup without yielding the event loop', () => {
  const subject = createHarness()

  subject.callbacks.get('Option+Space')!()

  // Asserted before any microtask flush on purpose. An await ahead of this work
  // parks the whole start on the next event-loop turn, which a hidden, idle,
  // App-Napped process may not take for seconds.
  assert.equal(subject.sessionService.getPhase(), 'starting')
  assert.equal(subject.activeAppLookups, 1)
})

test('the start interceptor is consulted synchronously and only intercepts when eligible', async () => {
  const ineligible = createHarness()
  let intercepts = 0
  ineligible.service.setStartInterceptor({
    isEligible: () => false,
    intercept: async () => {
      intercepts += 1
      return true
    }
  })
  ineligible.callbacks.get('Option+Space')!()
  // An ineligible interceptor must cost nothing: no intercept call, and the real
  // start work already done in the callback's own turn.
  assert.equal(intercepts, 0)
  assert.equal(ineligible.sessionService.getPhase(), 'starting')
  assert.equal(ineligible.activeAppLookups, 1)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(ineligible.starts.length, 1)

  const eligible = createHarness()
  eligible.service.setStartInterceptor({ isEligible: () => true, intercept: async () => true })
  eligible.callbacks.get('Option+Space')!()
  // The onboarding path may await, so nothing starts synchronously here.
  assert.equal(eligible.sessionService.getPhase(), 'idle')
  assert.equal(eligible.activeAppLookups, 0)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(eligible.starts, [])
  assert.equal(eligible.sessionService.getPhase(), 'idle')

  const declined = createHarness()
  declined.service.setStartInterceptor({ isEligible: () => true, intercept: async () => false })
  declined.callbacks.get('Option+Space')!()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(declined.starts.length, 1)
})

test('capture suspension releases Start without presenting it as blocked', () => {
  const subject = createHarness()
  const token = suspendCapture(subject)

  assert.ok(Number.isSafeInteger(token))
  assert.deepEqual([...subject.callbacks.keys()], [])
  assert.deepEqual(subject.unregistered, ['Option+Space'])
  const snapshot = subject.service.getShortcutSnapshot()
  assert.equal(snapshot.phase, 'capture-suspended')
  assert.equal(snapshot.startUsable, false)
  assert.equal(startBinding(snapshot).registration, 'inactive')
  // The binding is deliberately released, so onboarding must not raise a
  // "taken by another app" alert for the length of the edit.
  assert.equal(isStartShortcutBlocked(snapshot), false)
})

test('resume re-probes the accelerator instead of restoring a remembered state', () => {
  const restored = createHarness()
  const restoredToken = suspendCapture(restored)
  const resumed = restored.service.resumeShortcutsAfterCapture(restoredToken)
  assert.equal(resumed.phase, 'idle')
  assert.equal(resumed.startUsable, true)
  assert.equal(startBinding(resumed).registration, 'registered')
  assert.deepEqual([...restored.callbacks.keys()], ['Option+Space'])

  const claimed = createHarness()
  const claimedToken = suspendCapture(claimed)
  // Another application claims the accelerator while it is released.
  claimed.callbacks.set('Option+Space', () => undefined)
  const conflicted = claimed.service.resumeShortcutsAfterCapture(claimedToken)
  assert.equal(conflicted.phase, 'idle')
  assert.equal(conflicted.startUsable, false)
  assert.equal(startBinding(conflicted).registration, 'conflict')
  assert.equal(isStartShortcutBlocked(conflicted), true)
})

test('only the live suspension token resumes, and a resume without one is inert', () => {
  const subject = createHarness()
  const first = suspendCapture(subject)
  assert.equal(subject.service.resumeShortcutsAfterCapture(first).phase, 'idle')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])

  // Resuming again, with no suspension live, must not disturb anything.
  assert.equal(subject.service.resumeShortcutsAfterCapture(first).phase, 'idle')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])

  const second = suspendCapture(subject)
  assert.notEqual(second, first)
  assert.equal(subject.service.resumeShortcutsAfterCapture(first).phase, 'capture-suspended')
  assert.deepEqual([...subject.callbacks.keys()], [])
  assert.equal(subject.service.resumeShortcutsAfterCapture(second).phase, 'idle')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
})

test('a second suspend refreshes the expiry and reuses the live token', () => {
  const subject = createHarness()
  const first = suspendCapture(subject)
  const second = suspendCapture(subject)

  assert.equal(second, first)
  assert.equal(subject.timeouts.length, 2)
  assert.deepEqual([...subject.callbacks.keys()], [])
  assert.equal(subject.service.resumeShortcutsAfterCapture(first).phase, 'idle')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
})

test('no idle re-registration path re-arms Start while a capture suspension is live', async () => {
  const subject = createHarness()
  const token = suspendCapture(subject)

  subject.service.deactivateRecordingScopedHotkeys()
  assert.deepEqual([...subject.callbacks.keys()], [])
  subject.service.loadAndRegisterHotkeys()
  assert.deepEqual([...subject.callbacks.keys()], [])
  assert.equal(subject.service.getShortcutSnapshot().phase, 'capture-suspended')
  assert.equal(subject.service.resumeShortcutsAfterCapture(token).phase, 'idle')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])

  // A refused start runs the same rollback into deactivateRecordingScopedHotkeys.
  const rejected = createHarness({ overlayAcceptsStart: false })
  const rejectedToken = suspendCapture(rejected)
  assert.equal(await rejected.service.requestStart('tray'), false)
  assert.deepEqual([...rejected.callbacks.keys()], [])
  assert.equal(rejected.service.resumeShortcutsAfterCapture(rejectedToken).phase, 'idle')
  assert.deepEqual([...rejected.callbacks.keys()], ['Option+Space'])
})

test('a start opens the microphone before the foreground-app lookup resolves and keeps it for the accepted session', async () => {
  let resolveActiveApp: (value: { appName: string; bundleId: string } | null) => void = () =>
    undefined
  const subject = createHarness({
    activeApp: new Promise((resolve) => {
      resolveActiveApp = resolve
    })
  })

  const pending = subject.service.requestStart('hotkey')
  await Promise.resolve()
  const sessionId = subject.sessionService.getCurrent()?.sessionId
  assert.ok(sessionId)
  assert.deepEqual(subject.preparedCaptures, [sessionId])
  assert.equal(subject.starts.length, 0)

  resolveActiveApp({ appName: 'Notes', bundleId: 'com.apple.Notes' })
  assert.equal(await pending, true)
  assert.equal(subject.starts[0][2], sessionId)
  assert.deepEqual(subject.discardedCaptures, [])
})

test('a start the overlay refuses releases the microphone it had prepared', async () => {
  const subject = createHarness({ overlayAcceptsStart: false })

  assert.equal(await subject.service.requestStart('tray'), false)

  assert.equal(subject.preparedCaptures.length, 1)
  assert.deepEqual(subject.discardedCaptures, subject.preparedCaptures)
  // The refused start surfaces as a message; the microphone must not outlive it.
  assert.equal(subject.sessionService.getPhase(), 'message')
})

test('capture suspension is refused while a session is starting or recording', async () => {
  const starting = createHarness()
  assert.equal(starting.sessionService.beginStart('tray').accepted, true)
  const refusedStarting = starting.service.suspendShortcutsForCapture()
  assert.equal(refusedStarting.status, 'error')
  assert.equal(refusedStarting.status === 'error' && refusedStarting.code, 'ACTIVE_RECORDING')
  assert.match(
    refusedStarting.status === 'error' ? refusedStarting.message : '',
    /Finish or cancel the current recording/
  )
  assert.deepEqual([...starting.callbacks.keys()], ['Option+Space'])

  const recording = createHarness()
  await activateSession(recording)
  const refusedRecording = recording.service.suspendShortcutsForCapture()
  assert.equal(refusedRecording.status, 'error')
  assert.equal(refusedRecording.status === 'error' && refusedRecording.code, 'ACTIVE_RECORDING')
  assert.equal(refusedRecording.snapshot.phase, 'session-live')
})

test('a recording force-releases a capture suspension it overtakes', () => {
  const subject = createHarness()
  const token = suspendCapture(subject)
  assert.equal(subject.sessionService.beginStart('hotkey').accepted, true)
  const session = subject.sessionService.getCurrent()
  assert.ok(session)
  subject.sessionService.markRecordingStarted(session.sessionId, 1)

  assert.equal(subject.service.activateRecordingScopedHotkeys(session.sessionId), true)
  assert.equal(subject.service.getShortcutSnapshot().phase, 'session-live')
  // The overtaken suspension cannot resume out from under the live session.
  assert.equal(subject.service.resumeShortcutsAfterCapture(token).phase, 'session-live')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space', 'Shift+Space', 'Escape'])

  subject.service.deactivateRecordingScopedHotkeys()
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
})

test('the main-owned expiry resumes a stranded capture and a resumed expiry is inert', () => {
  const expired = createHarness()
  suspendCapture(expired)
  assert.equal(expired.timeouts.length, 1)
  expired.timeouts[0]!()
  assert.equal(expired.service.getShortcutSnapshot().phase, 'idle')
  assert.deepEqual([...expired.callbacks.keys()], ['Option+Space'])

  // The fake clearTimeout deliberately retains callbacks, so the token guard —
  // not the timer handle — is what proves a resumed expiry cannot fire late.
  const resumed = createHarness()
  const token = suspendCapture(resumed)
  resumed.service.resumeShortcutsAfterCapture(token)
  const later = suspendCapture(resumed)
  assert.notEqual(later, token)
  resumed.timeouts[0]!()
  assert.equal(resumed.service.getShortcutSnapshot().phase, 'capture-suspended')
  assert.deepEqual([...resumed.callbacks.keys()], [])
})

test('dispose during a capture suspension leaves nothing registered and disarms the expiry', () => {
  const subject = createHarness()
  suspendCapture(subject)
  subject.service.dispose()

  assert.deepEqual([...subject.callbacks.keys()], [])
  subject.timeouts[0]!()
  assert.deepEqual([...subject.callbacks.keys()], [])
  assert.equal(subject.service.getShortcutSnapshot().phase, 'idle')
})

test('a successful save releases the capture suspension for Start and non-Start edits alike', () => {
  const startEdit = createHarness()
  suspendCapture(startEdit)
  const started = startEdit.service.updateShortcut('start', 'Option+F1')
  assert.equal(started.status, 'success')
  assert.equal(started.snapshot.phase, 'idle')
  assert.equal(started.snapshot.startUsable, true)
  assert.equal(startBinding(started.snapshot).registration, 'registered')
  assert.deepEqual([...startEdit.callbacks.keys()], ['Option+F1'])

  // The dictation-is-dead case: `startChanged` is false here, so without the
  // release nothing re-arms Start and the gate holds it down until expiry.
  const stopEdit = createHarness()
  suspendCapture(stopEdit)
  assert.deepEqual([...stopEdit.callbacks.keys()], [])
  const stopped = stopEdit.service.updateShortcut('stop-review', 'Option+F2')
  assert.equal(stopped.status, 'success')
  assert.equal(stopped.snapshot.phase, 'idle')
  assert.equal(stopped.snapshot.startUsable, true)
  assert.deepEqual([...stopEdit.callbacks.keys()], ['Option+Space'])

  const cancelEdit = createHarness()
  suspendCapture(cancelEdit)
  const cancelled = cancelEdit.service.updateShortcut('cancel', 'Option+F3')
  assert.equal(cancelled.status, 'success')
  assert.equal(cancelled.snapshot.phase, 'idle')
  assert.deepEqual([...cancelEdit.callbacks.keys()], ['Option+Space'])
})

test('reset while suspended releases the suspension and re-arms the default Start', () => {
  const subject = createHarness({
    settings: {
      [SettingsKeys.HOTKEY_START]: 'Option+F1',
      [SettingsKeys.HOTKEY_STOP_INSERT]: 'Option+F1',
      [SettingsKeys.HOTKEY_STOP_EDIT]: 'Option+F3',
      [SettingsKeys.HOTKEY_CANCEL]: 'Option+F4'
    }
  })
  suspendCapture(subject)
  const reset = subject.service.resetShortcuts()

  assert.equal(reset.status, 'success')
  assert.equal(reset.snapshot.phase, 'idle')
  assert.equal(reset.snapshot.startUsable, true)
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
})

test('a failed save keeps the capture suspension live so the editor can retry', () => {
  const conflicted = createHarness({ conflicts: ['Option+F2'] })
  const conflictToken = suspendCapture(conflicted)
  const conflict = conflicted.service.updateShortcut('stop-review', 'Option+F2')
  assert.equal(conflict.status, 'error')
  assert.equal(conflict.status === 'error' && conflict.code, 'REGISTRATION_CONFLICT')
  assert.equal(conflict.snapshot.phase, 'capture-suspended')
  assert.deepEqual([...conflicted.callbacks.keys()], [])
  assert.equal(conflicted.service.resumeShortcutsAfterCapture(conflictToken).phase, 'idle')
  assert.deepEqual([...conflicted.callbacks.keys()], ['Option+Space'])

  const failed = createHarness({ failSave: true })
  suspendCapture(failed)
  const persistence = failed.service.updateShortcut('stop-review', 'Option+F5')
  assert.equal(persistence.status, 'error')
  assert.equal(persistence.status === 'error' && persistence.code, 'PERSISTENCE_FAILED')
  assert.equal(persistence.snapshot.phase, 'capture-suspended')
  assert.deepEqual([...failed.callbacks.keys()], [])

  const refused = createHarness()
  suspendCapture(refused)
  const bare = refused.service.updateShortcut('start', 'Space')
  assert.equal(bare.status, 'error')
  assert.equal(bare.status === 'error' && bare.code, 'BARE_KEY')
  assert.equal(bare.snapshot.phase, 'capture-suspended')
  assert.deepEqual([...refused.callbacks.keys()], [])
})

test('a late resume after a successful save is inert and cannot double-register Start', () => {
  const subject = createHarness()
  const token = suspendCapture(subject)
  assert.equal(subject.service.updateShortcut('cancel', 'Option+F6').status, 'success')
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
  const registrations = subject.registered.filter((value) => value === 'Option+Space').length

  const late = subject.service.resumeShortcutsAfterCapture(token)
  assert.equal(late.phase, 'idle')
  assert.equal(late.startUsable, true)
  assert.deepEqual([...subject.callbacks.keys()], ['Option+Space'])
  assert.equal(subject.registered.filter((value) => value === 'Option+Space').length, registrations)
})

test('a save that changes nothing still releases the capture suspension', () => {
  // Reset stays clickable mid-capture, so pressing it on an already-default
  // profile is the reachable path into the early success return.
  const reset = createHarness()
  suspendCapture(reset)
  assert.deepEqual([...reset.callbacks.keys()], [])
  const resetResult = reset.service.resetShortcuts()
  assert.equal(resetResult.status, 'success')
  assert.equal(resetResult.snapshot.phase, 'idle')
  assert.equal(resetResult.snapshot.startUsable, true)
  assert.equal(startBinding(resetResult.snapshot).registration, 'registered')
  assert.deepEqual([...reset.callbacks.keys()], ['Option+Space'])

  for (const [action, accelerator] of [
    ['cancel', 'Escape'],
    ['stop-review', 'Shift+Space']
  ] as const) {
    const resubmit = createHarness()
    suspendCapture(resubmit)
    const result = resubmit.service.updateShortcut(action, accelerator)
    assert.equal(result.status, 'success')
    assert.equal(result.snapshot.phase, 'idle')
    assert.equal(result.snapshot.startUsable, true)
    assert.deepEqual([...resubmit.callbacks.keys()], ['Option+Space'])
  }
})
