import assert from 'node:assert/strict'
import test from 'node:test'

import { TranscriptionErrorCode } from '../src/common/ipcEvents.ts'
import { isOverlayRecordingLayout } from '../src/common/overlayGeometry.ts'
import { initialOverlayUiState, reduceOverlayUiState } from '../src/common/types/overlayUiState.ts'

test('overlay layout validation accepts only the typed sticky values', () => {
  assert.equal(isOverlayRecordingLayout('expanded'), true)
  assert.equal(isOverlayRecordingLayout('collapsed'), true)
  assert.equal(isOverlayRecordingLayout('compact'), false)
  assert.equal(isOverlayRecordingLayout(null), false)
})

test('overlay reducer preserves layout/hover/menu into processing and ignores stale events', () => {
  let state = initialOverlayUiState('collapsed')
  state = reduceOverlayUiState(state, { type: 'session-recording', sessionId: 'current' })
  state = reduceOverlayUiState(state, { type: 'hover', sessionId: 'current', hover: true })
  state = reduceOverlayUiState(state, { type: 'menu', sessionId: 'current', menu: 'more' })
  const beforeStale = state
  state = reduceOverlayUiState(state, { type: 'session-processing', sessionId: 'stale' })
  assert.equal(state, beforeStale)
  state = reduceOverlayUiState(state, { type: 'session-processing', sessionId: 'current' })
  assert.deepEqual(state, {
    kind: 'processing',
    sessionId: 'current',
    layout: 'collapsed',
    hover: true,
    menu: 'more'
  })
})

test('menu pins hover and layout changes require a current user-layout action', () => {
  let state = reduceOverlayUiState(initialOverlayUiState(), {
    type: 'session-recording',
    sessionId: 'current'
  })
  state = reduceOverlayUiState(state, { type: 'menu', sessionId: 'current', menu: 'more' })
  state = reduceOverlayUiState(state, { type: 'hover', sessionId: 'current', hover: false })
  assert.equal(state.kind === 'recording' && state.hover, true)
  const stale = reduceOverlayUiState(state, {
    type: 'user-layout',
    sessionId: 'stale',
    layout: 'collapsed'
  })
  assert.equal(stale, state)
  state = reduceOverlayUiState(state, {
    type: 'user-layout',
    sessionId: 'current',
    layout: 'collapsed'
  })
  assert.equal(state.layout, 'collapsed')
})

test('hover reconciliation can clear or retain hover after a menu closes', () => {
  let state = reduceOverlayUiState(initialOverlayUiState(), {
    type: 'session-recording',
    sessionId: 'current'
  })
  state = reduceOverlayUiState(state, { type: 'menu', sessionId: 'current', menu: 'more' })
  state = reduceOverlayUiState(state, { type: 'hover', sessionId: 'current', hover: false })
  assert.equal(state.kind === 'recording' && state.hover, true)
  state = reduceOverlayUiState(state, { type: 'menu', sessionId: 'current', menu: null })
  state = reduceOverlayUiState(state, { type: 'hover', sessionId: 'current', hover: false })
  assert.equal(state.kind === 'recording' && state.hover, false)
  state = reduceOverlayUiState(state, { type: 'hover', sessionId: 'current', hover: true })
  assert.equal(state.kind === 'recording' && state.hover, true)
})

test('message can follow a completed exit and stale events cannot replace it', () => {
  let state = initialOverlayUiState('collapsed')
  state = reduceOverlayUiState(state, {
    type: 'message',
    sessionId: 'message-session',
    level: 'warning',
    text: 'We didn’t detect any speech in this dictation',
    code: TranscriptionErrorCode.NO_SPEECH_DETECTED
  })
  assert.deepEqual(state, {
    kind: 'message',
    sessionId: 'message-session',
    layout: 'collapsed',
    level: 'warning',
    text: 'We didn’t detect any speech in this dictation',
    code: TranscriptionErrorCode.NO_SPEECH_DETECTED
  })
  const stale = reduceOverlayUiState(state, {
    type: 'message',
    sessionId: 'stale-session',
    level: 'error',
    text: 'Stale failure'
  })
  assert.equal(stale, state)
})
