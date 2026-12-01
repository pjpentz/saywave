// visualizerHandoff.ts
// A one-slot baton passed from the live recording visualizer to the processing
// loader. VisualizerCanvas stores a snapshot of its final frame when it
// unmounts; ProcessingLoader claims it moments later and morphs either the
// tape or compact meter into the loader's steady state.

import type { StyleRuntimeState, TapeHistory, VisualizerStyleId } from './visualizerCore'
import type { VoiceFeatures } from '@common/voiceFeatures'

export interface VisualizerHandoff {
  styleId: VisualizerStyleId
  /** The amplitude history the style was reading (already tape-rate matched) */
  history: TapeHistory
  /** The style's per-canvas runtime state at capture. */
  runtime: StyleRuntimeState
  /** Monotonic visualizer clock — continuing it keeps palette drift and blink phases seamless */
  time: number
  /** Exact final semantic voice frame, used to keep the morph source seamless. */
  voice: VoiceFeatures
  /** Canvas CSS size at capture, used to preserve geometry across the handoff. */
  w: number
  h: number
  /** 0 is the expanded tape, 1 is the collapsed centered amplitude meter. */
  compactMix: number
  capturedAt: number
}

// A snapshot is only meaningful for the loader that mounts right after the
// recording view unmounts; anything older is a leftover from a style switch
// or an abandoned recording.
const MAX_AGE_MS = 1500

let slot: VisualizerHandoff | null = null

export const storeVisualizerHandoff = (handoff: VisualizerHandoff): void => {
  slot = handoff
}

/**
 * Claim the pending handoff if it matches the style and is fresh. The slot is
 * deliberately not cleared — freshness bounds it, and leaving it in place
 * keeps StrictMode's double-mounted effects from losing the morph in dev.
 */
export const claimVisualizerHandoff = (styleId: VisualizerStyleId): VisualizerHandoff | null => {
  if (!slot || slot.styleId !== styleId) return null
  if (performance.now() - slot.capturedAt > MAX_AGE_MS) {
    slot = null
    return null
  }
  return slot
}
