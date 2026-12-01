import type { OverlayLayout } from '../overlayGeometry'
import type { TranscriptionErrorCode } from '../ipcEvents'

export type OverlayMenu = null | 'more' | 'refinement' | 'appearance'

export type OverlayUiState =
  | { kind: 'hidden'; layout: OverlayLayout }
  | {
      kind: 'recording' | 'processing'
      sessionId: string
      layout: OverlayLayout
      hover: boolean
      menu: OverlayMenu
    }
  | {
      kind: 'message'
      sessionId: string
      layout: OverlayLayout
      level: 'error' | 'warning'
      text: string
      code?: TranscriptionErrorCode
    }

export type OverlayUiAction =
  | { type: 'initialize-layout'; layout: OverlayLayout }
  | { type: 'session-recording'; sessionId: string }
  | { type: 'session-processing'; sessionId: string }
  | { type: 'session-hidden'; sessionId?: string }
  | { type: 'hover'; sessionId: string; hover: boolean }
  | { type: 'menu'; sessionId: string; menu: OverlayMenu }
  | { type: 'user-layout'; sessionId: string; layout: OverlayLayout }
  | {
      type: 'message'
      sessionId: string
      level: 'error' | 'warning'
      text: string
      code?: TranscriptionErrorCode
    }

export const initialOverlayUiState = (layout: OverlayLayout = 'expanded'): OverlayUiState => ({
  kind: 'hidden',
  layout
})

const sessionMatches = (state: OverlayUiState, sessionId: string): boolean =>
  state.kind !== 'hidden' && state.sessionId === sessionId

/** Pure V2 UI reducer. Session-tagged stale events are deliberately ignored. */
export const reduceOverlayUiState = (
  state: OverlayUiState,
  action: OverlayUiAction
): OverlayUiState => {
  switch (action.type) {
    case 'initialize-layout':
      return state.kind === 'hidden' ? { ...state, layout: action.layout } : state
    case 'session-recording':
      if (state.kind !== 'hidden' && state.sessionId !== action.sessionId) return state
      if (state.kind === 'recording' && state.sessionId === action.sessionId) return state
      return {
        kind: 'recording',
        sessionId: action.sessionId,
        layout: state.layout,
        hover: false,
        menu: null
      }
    case 'session-processing':
      if (!sessionMatches(state, action.sessionId)) return state
      if (state.kind !== 'recording' && state.kind !== 'processing') return state
      return { ...state, kind: 'processing' }
    case 'session-hidden':
      if (action.sessionId && !sessionMatches(state, action.sessionId)) return state
      return { kind: 'hidden', layout: state.layout }
    case 'hover':
      if (!sessionMatches(state, action.sessionId)) return state
      if (state.kind !== 'recording' && state.kind !== 'processing') return state
      return { ...state, hover: state.menu !== null ? true : action.hover }
    case 'menu':
      if (!sessionMatches(state, action.sessionId)) return state
      if (state.kind !== 'recording' && state.kind !== 'processing') return state
      return { ...state, menu: action.menu, hover: action.menu !== null || state.hover }
    case 'user-layout':
      if (!sessionMatches(state, action.sessionId)) return state
      return { ...state, layout: action.layout }
    case 'message':
      if (state.kind !== 'hidden' && !sessionMatches(state, action.sessionId)) return state
      return {
        kind: 'message',
        sessionId: action.sessionId,
        layout: state.layout,
        level: action.level,
        text: action.text,
        ...(action.code === undefined ? {} : { code: action.code })
      }
  }
}
