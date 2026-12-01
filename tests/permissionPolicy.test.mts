import assert from 'node:assert/strict'
import test from 'node:test'

import { installPermissionPolicy } from '../src/main/services/PermissionPolicy.ts'

type RequestHandler = (
  webContents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
  details: Record<string, unknown>
) => void
type CheckHandler = (
  webContents: unknown,
  permission: string,
  origin: string,
  details: Record<string, unknown>
) => boolean

const ONBOARDING_ID = 7
const OVERLAY_ID = 9

const install = (): { request: RequestHandler; check: CheckHandler } => {
  let request: RequestHandler | undefined
  let check: CheckHandler | undefined
  installPermissionPolicy(
    {
      setPermissionRequestHandler: (handler: unknown) => {
        request = handler as RequestHandler
      },
      setPermissionCheckHandler: (handler: unknown) => {
        check = handler as CheckHandler
      }
    } as never,
    { isOnboardingSender: (senderId) => senderId === ONBOARDING_ID }
  )
  assert.ok(request && check)
  return { request, check }
}

const contents = (id: number): unknown => ({ id, isDestroyed: () => false })

const requestGranted = (
  request: RequestHandler,
  webContents: unknown,
  permission: string,
  details: Record<string, unknown> = {}
): boolean => {
  let granted: boolean | undefined
  request(webContents, permission, (value) => (granted = value), details)
  assert.notEqual(granted, undefined)
  return granted as boolean
}

test('only the Getting Started meter may open the microphone, and only for audio', () => {
  const { request, check } = install()
  assert.equal(
    requestGranted(request, contents(ONBOARDING_ID), 'media', { mediaTypes: ['audio'] }),
    true
  )
  assert.equal(check(contents(ONBOARDING_ID), 'media', 'file://', { mediaType: 'audio' }), true)

  // A compromised overlay or Review window cannot start its own recording.
  assert.equal(
    requestGranted(request, contents(OVERLAY_ID), 'media', { mediaTypes: ['audio'] }),
    false
  )
  assert.equal(check(contents(OVERLAY_ID), 'media', 'file://', { mediaType: 'audio' }), false)
  // Even the onboarding window never gets the camera.
  assert.equal(
    requestGranted(request, contents(ONBOARDING_ID), 'media', { mediaTypes: ['audio', 'video'] }),
    false
  )
  assert.equal(check(contents(ONBOARDING_ID), 'media', 'file://', { mediaType: 'video' }), false)
})

test('windows can write to the clipboard for Copy but can never read it', () => {
  const { request, check } = install()
  for (const id of [ONBOARDING_ID, OVERLAY_ID]) {
    assert.equal(requestGranted(request, contents(id), 'clipboard-sanitized-write'), true)
    assert.equal(check(contents(id), 'clipboard-sanitized-write', 'file://', {}), true)
    assert.equal(requestGranted(request, contents(id), 'clipboard-read'), false)
    assert.equal(check(contents(id), 'clipboard-read', 'file://', {}), false)
  }
})

test('every other browser permission and any unknown requester is denied', () => {
  const { request, check } = install()
  for (const permission of ['geolocation', 'notifications', 'openExternal', 'fullscreen']) {
    assert.equal(requestGranted(request, contents(ONBOARDING_ID), permission), false)
    assert.equal(check(contents(OVERLAY_ID), permission, 'file://', {}), false)
  }
  assert.equal(requestGranted(request, null, 'clipboard-sanitized-write'), false)
  assert.equal(check(null, 'media', 'file://', { mediaType: 'audio' }), false)
})
