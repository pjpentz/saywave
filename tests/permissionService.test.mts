import assert from 'node:assert/strict'
import test from 'node:test'

import type { MicrophonePermissionState } from '../src/common/types/onboarding.ts'
import {
  MACOS_PERMISSION_SETTINGS_URLS,
  PermissionService,
  type PermissionAppLifecycle,
  type PermissionClock,
  type PermissionNativePort
} from '../src/main/features/readiness/PermissionService.ts'

interface PermissionHarness {
  service: PermissionService
  focus(): void
  runNextTimer(): void
  microphoneReads: number
  accessibilityReads: number
  opened: string[]
  relaunches: number
  clearedTimers: number
  setMicrophone(value: MicrophonePermissionState): void
  setAccessibility(value: boolean): void
}

const createHarness = (
  options: {
    platform?: NodeJS.Platform
    microphone?: MicrophonePermissionState
    accessibility?: boolean
    throwMicrophone?: boolean
    throwAccessibility?: boolean
    throwOpen?: boolean
    throwRelaunch?: boolean
  } = {}
): PermissionHarness => {
  let microphone = options.microphone ?? 'not-determined'
  let accessibility = options.accessibility ?? false
  let microphoneReads = 0
  let accessibilityReads = 0
  let relaunches = 0
  let clearedTimers = 0
  let focusListener: (() => void) | null = null
  const timers: Array<() => void> = []
  const opened: string[] = []
  const native: PermissionNativePort = {
    platform: options.platform ?? 'darwin',
    getMicrophoneStatus() {
      microphoneReads += 1
      if (options.throwMicrophone) throw new Error('fake microphone read failure')
      return microphone
    },
    isAccessibilityTrusted() {
      accessibilityReads += 1
      if (options.throwAccessibility) throw new Error('fake accessibility read failure')
      return accessibility
    },
    async openExternal(url) {
      opened.push(url)
      if (options.throwOpen) throw new Error('fake open failure')
    },
    async relaunch() {
      relaunches += 1
      if (options.throwRelaunch) throw new Error('fake relaunch failure')
    }
  }
  const lifecycle: PermissionAppLifecycle = {
    onFocus(listener) {
      focusListener = listener
      return () => {
        focusListener = null
      }
    }
  }
  const clock: PermissionClock = {
    setTimeout(callback) {
      timers.push(callback)
      return callback as never
    },
    clearTimeout() {
      clearedTimers += 1
    }
  }
  const service = new PermissionService({
    native,
    lifecycle,
    clock,
    pollingIntervalMilliseconds: 10,
    maximumFocusPolls: 3
  })
  return {
    service,
    focus: () => focusListener?.(),
    runNextTimer: () => {
      const timer = timers.shift()
      assert.ok(timer)
      timer()
    },
    get microphoneReads() {
      return microphoneReads
    },
    get accessibilityReads() {
      return accessibilityReads
    },
    opened,
    get relaunches() {
      return relaunches
    },
    get clearedTimers() {
      return clearedTimers
    },
    setMicrophone(value) {
      microphone = value
    },
    setAccessibility(value) {
      accessibility = value
    }
  }
}

test('construction and refresh are passive probes with no prompt-like side effects', () => {
  const subject = createHarness({ microphone: 'granted', accessibility: true })

  assert.deepEqual(subject.service.getProbe(), {
    microphone: 'granted',
    accessibility: 'ready'
  })
  assert.equal(subject.microphoneReads, 1)
  assert.equal(subject.accessibilityReads, 1)
  assert.deepEqual(subject.opened, [])
  assert.equal(subject.relaunches, 0)

  subject.setMicrophone('denied')
  assert.deepEqual(subject.service.refresh(), {
    microphone: 'denied',
    accessibility: 'ready'
  })
  assert.deepEqual(subject.opened, [])
  assert.equal(subject.relaunches, 0)
})

test('macOS permission actions use the exact fixed System Settings deep links', async () => {
  const subject = createHarness()

  assert.deepEqual(await subject.service.openSystemSettings('microphone'), { status: 'success' })
  assert.deepEqual(await subject.service.openSystemSettings('accessibility'), {
    status: 'success'
  })
  assert.deepEqual(subject.opened, [
    MACOS_PERMISSION_SETTINGS_URLS.microphone,
    MACOS_PERMISSION_SETTINGS_URLS.accessibility
  ])

  const unsupported = createHarness({ platform: 'win32' })
  const result = await unsupported.service.openSystemSettings('microphone')
  assert.equal(result.status, 'error')
  assert.equal(result.code, 'UNSUPPORTED_PLATFORM')
  assert.deepEqual(unsupported.opened, [])

  const failed = createHarness({ throwOpen: true })
  const failedResult = await failed.service.openSystemSettings('accessibility')
  assert.equal(failedResult.status, 'error')
  assert.equal(failedResult.code, 'OPEN_SETTINGS_FAILED')
})

test('focus regain refreshes and polls a false to true Accessibility transition', () => {
  const subject = createHarness({ accessibility: false })
  const observed: string[] = []
  subject.service.onProbeChanged((probe) => observed.push(probe.accessibility))

  subject.focus()
  assert.equal(subject.accessibilityReads, 2)
  subject.setAccessibility(true)
  subject.runNextTimer()

  assert.equal(subject.service.getProbe().accessibility, 'relaunch-required')
  assert.deepEqual(observed, ['relaunch-required'])
  assert.equal(subject.accessibilityReads, 3)
})

test('already trusted at launch is ready and does not manufacture a relaunch requirement', () => {
  const subject = createHarness({ accessibility: true })
  assert.equal(subject.service.getProbe().accessibility, 'ready')

  subject.focus()
  assert.equal(subject.service.getProbe().accessibility, 'ready')
  assert.equal(subject.accessibilityReads, 2)
})

test('relaunch is explicit, finite, and allowed only after Accessibility changed to trusted', async () => {
  const subject = createHarness({ accessibility: false })
  const premature = await subject.service.relaunchForAccessibility()
  assert.equal(premature.status, 'error')
  assert.equal(premature.code, 'RELAUNCH_NOT_REQUIRED')
  assert.equal(subject.relaunches, 0)

  subject.setAccessibility(true)
  subject.service.refresh()
  assert.deepEqual(await subject.service.relaunchForAccessibility(), { status: 'success' })
  assert.equal(subject.relaunches, 1)

  const failed = createHarness({ accessibility: false, throwRelaunch: true })
  failed.setAccessibility(true)
  failed.service.refresh()
  const failedResult = await failed.service.relaunchForAccessibility()
  assert.equal(failedResult.status, 'error')
  assert.equal(failedResult.code, 'RELAUNCH_FAILED')
  assert.equal(failed.relaunches, 1)
})

test('native probe failures are finite unknown states and dispose removes focus polling', () => {
  const subject = createHarness({ throwMicrophone: true, throwAccessibility: true })
  assert.deepEqual(subject.service.getProbe(), {
    microphone: 'unknown',
    accessibility: 'unknown'
  })

  subject.focus()
  subject.service.dispose()
  assert.equal(subject.clearedTimers, 1)
  const readsAfterDispose = subject.accessibilityReads
  subject.focus()
  assert.equal(subject.accessibilityReads, readsAfterDispose)
})
