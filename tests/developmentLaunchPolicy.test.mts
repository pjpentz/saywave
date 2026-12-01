import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isNormalDevelopmentLaunch,
  resolveDevelopmentLaunchSurface,
  resolveUserDataDirectoryName
} from '../src/main/DevelopmentLaunchPolicy.ts'

test('only an electron-vite dev launch receives development startup behavior', () => {
  const normalDevelopmentLaunch = {
    electronViteRendererUrl: 'http://127.0.0.1:5173',
    isPackaged: false,
    hasE2eFixtureLaunch: false,
    hasPackagedSmokeLaunch: false
  }

  assert.equal(isNormalDevelopmentLaunch(normalDevelopmentLaunch), true)
  assert.equal(isNormalDevelopmentLaunch({ ...normalDevelopmentLaunch, isPackaged: true }), false)
  assert.equal(
    isNormalDevelopmentLaunch({ ...normalDevelopmentLaunch, hasE2eFixtureLaunch: true }),
    false
  )
  assert.equal(
    isNormalDevelopmentLaunch({ ...normalDevelopmentLaunch, hasPackagedSmokeLaunch: true }),
    false
  )
  assert.equal(
    isNormalDevelopmentLaunch({ ...normalDevelopmentLaunch, electronViteRendererUrl: undefined }),
    false
  )
})

test('development uses an isolated profile while production preserves its stable identity', () => {
  assert.equal(resolveUserDataDirectoryName(true), 'Saywave-Development')
  assert.equal(resolveUserDataDirectoryName(false), 'Saywave')
})

test('development always chooses a visible launch surface', () => {
  assert.equal(resolveDevelopmentLaunchSurface(true, false), 'onboarding')
  assert.equal(resolveDevelopmentLaunchSurface(true, true), 'full-app')
  assert.equal(resolveDevelopmentLaunchSurface(false, false), 'onboarding')
  assert.equal(resolveDevelopmentLaunchSurface(false, true), 'tray-only')
})
