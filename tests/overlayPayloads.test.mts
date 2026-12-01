import assert from 'node:assert/strict'
import test from 'node:test'

import { TranscriptionErrorCode } from '../src/common/ipcEvents.ts'

import {
  isOverlayMenuStatePayload,
  isOverlaySessionActionPayload,
  resolveMirroredMenuBounds
} from '../src/common/types/overlayMenu.ts'
import {
  isSessionMessageActionPayload,
  isSessionMessageBoundsPayload,
  isSessionMessagePayload
} from '../src/common/types/transcriptionSession.ts'

test('menu mirror keeps newer bounds when a same-menu null update arrives out of order', () => {
  const measured = { x: 32, y: 42, width: 352, height: 361 }
  assert.deepEqual(
    resolveMirroredMenuBounds('appearance', measured, { menu: 'appearance', bounds: null }),
    measured
  )
  assert.equal(
    resolveMirroredMenuBounds(
      'more',
      { x: 90, y: 156, width: 236, height: 256 },
      { menu: 'appearance', bounds: null }
    ),
    null
  )
  assert.equal(
    resolveMirroredMenuBounds('appearance', measured, { menu: null, bounds: null }),
    null
  )
})

test('overlay menu and explicit session-action payload guards reject malformed boundaries', () => {
  assert.equal(
    isOverlayMenuStatePayload({
      sessionId: 'session',
      menu: 'appearance',
      bounds: { x: 32, y: 42, width: 352, height: 361 }
    }),
    true
  )
  assert.equal(
    isOverlayMenuStatePayload({
      sessionId: 'session',
      menu: 'appearance',
      bounds: { x: 32, y: 42, width: -1, height: 361 }
    }),
    false
  )
  assert.equal(isOverlayMenuStatePayload({ sessionId: '', menu: 'more', bounds: null }), false)
  for (const action of ['insert', 'review', 'cancel']) {
    assert.equal(isOverlaySessionActionPayload({ sessionId: 'session', action }), true)
  }
  assert.equal(isOverlaySessionActionPayload({ sessionId: 'session', action: 'edit' }), false)
})

test('message payload guards reject stale-shaped and unbounded IPC data', () => {
  assert.equal(
    isSessionMessagePayload({ sessionId: 'session', level: 'error', text: 'Failed' }),
    true
  )
  assert.equal(
    isSessionMessagePayload({
      sessionId: 'session',
      level: 'warning',
      text: 'No speech was detected.',
      code: TranscriptionErrorCode.NO_SPEECH_DETECTED
    }),
    true
  )
  assert.equal(
    isSessionMessagePayload({
      sessionId: 'session',
      level: 'warning',
      text: 'No speech was detected.',
      code: 'UNTRUSTED_CODE'
    }),
    false
  )
  assert.equal(
    isSessionMessagePayload({ sessionId: 'session', level: 'notice', text: 'Failed' }),
    false
  )
  assert.equal(
    isSessionMessageBoundsPayload({
      sessionId: 'session',
      bounds: { x: 42, y: 300, width: 332, height: 116 }
    }),
    true
  )
  assert.equal(
    isSessionMessageBoundsPayload({
      sessionId: 'session',
      bounds: { x: Number.NaN, y: 300, width: 332, height: 116 }
    }),
    false
  )
  assert.equal(
    isSessionMessageBoundsPayload({
      sessionId: 'session',
      bounds: { x: 42, y: 300, width: -332, height: 116 }
    }),
    false
  )
  assert.equal(isSessionMessageActionPayload({ sessionId: 'session', action: 'retry' }), true)
  assert.equal(isSessionMessageActionPayload({ sessionId: 'session', action: 'close' }), false)
})
