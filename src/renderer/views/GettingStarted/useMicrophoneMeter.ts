import { useCallback, useEffect, useRef, useState } from 'react'

import {
  MicrophoneMeterSession,
  type MicrophoneAudioContextPort,
  type MicrophoneMeterSnapshot,
  type MicrophoneStreamPort
} from './MicrophoneMeterSession'

export type { MicrophoneMeterState } from './MicrophoneMeterSession'

export interface MicrophoneMeter extends MicrophoneMeterSnapshot {
  /** Ephemeral proof that this onboarding window has opened a live stream. */
  provedThisSession: boolean
  start: () => Promise<void>
  stop: () => void
}

const INITIAL_SNAPSHOT: MicrophoneMeterSnapshot = {
  state: 'idle',
  level: 0,
  error: null,
  deviceName: null
}

interface MicrophoneMeterViewState {
  snapshot: MicrophoneMeterSnapshot
  provedThisSession: boolean
}

/** Keeps the permission gesture, stream ownership, meter, and teardown in one renderer-only seam. */
export const useMicrophoneMeter = (active: boolean): MicrophoneMeter => {
  const [meterState, setMeterState] = useState<MicrophoneMeterViewState>({
    snapshot: INITIAL_SNAPSHOT,
    provedThisSession: false
  })
  const sessionRef = useRef<MicrophoneMeterSession | null>(null)
  if (!sessionRef.current) {
    sessionRef.current = new MicrophoneMeterSession(
      {
        getUserMedia: async () =>
          (await navigator.mediaDevices.getUserMedia({ audio: true })) as MicrophoneStreamPort,
        createAudioContext: () =>
          new window.AudioContext() as unknown as MicrophoneAudioContextPort,
        requestFrame: (callback) => window.requestAnimationFrame(callback),
        cancelFrame: (frame) => window.cancelAnimationFrame(frame)
      },
      (snapshot) =>
        setMeterState((current) => ({
          snapshot,
          // This proof is intentionally renderer-only. A live publisher and
          // its proof arrive in the same React update, while off-screen
          // teardown keeps the proof for a clean re-entry check.
          provedThisSession:
            snapshot.state === 'live'
              ? true
              : snapshot.state === 'denied' || snapshot.state === 'unavailable'
                ? false
                : current.provedThisSession
        }))
    )
  }

  useEffect(() => {
    sessionRef.current?.setActive(active)
  }, [active])

  useEffect(
    () => () => {
      sessionRef.current?.dispose()
    },
    []
  )

  const start = useCallback(async (): Promise<void> => {
    await sessionRef.current?.start()
  }, [])
  const stop = useCallback((): void => sessionRef.current?.stop(), [])

  return { ...meterState.snapshot, provedThisSession: meterState.provedThisSession, start, stop }
}
