import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import { MOTION } from '@common/overlayGeometry'
import { SettingsKeys, type StartRecordingPayload } from '@common/ipcEvents'
import type {
  SessionCancelPayload,
  SessionExitPayload,
  SessionRecordingLivePayload,
  SessionStartPayload,
  SessionMessagePayload,
  SessionStopPayload,
  SessionVoiceFeaturesPayload
} from '@common/types/transcriptionSession'

import { SILENT_VOICE_FEATURES, type VoiceFeatures } from '@common/voiceFeatures'
import { createSoundCueScheduler, type SessionSoundEvent } from './SoundCueScheduler'
import { createWebAudioSoundCuePort } from './WebAudioSoundCuePort'
import { unwrapSettingValue } from './settingValue'

export type V2TranscriptionPhase =
  | 'hidden'
  | 'starting'
  | 'recording'
  | 'processing'
  | 'finalizing'
  | 'exiting'
  | 'error'

interface V2TranscriptionState {
  phase: V2TranscriptionPhase
  sessionId: string | null
  startedAt: number | null
  appInfo: StartRecordingPayload
  message: Pick<SessionMessagePayload, 'level' | 'text' | 'code'> | null
  voiceFeaturesRef: MutableRefObject<VoiceFeatures>
}

const soundCues = createSoundCueScheduler(createWebAudioSoundCuePort())

/**
 * Read once per session so a change in Settings applies to the next dictation.
 * The setting defaults on, so only an explicit false silences the cues.
 */
const readPlaySoundsSetting = async (): Promise<boolean> => {
  try {
    const result = await window.api.getSetting(SettingsKeys.PLAY_SOUNDS)
    return unwrapSettingValue(result) !== false
  } catch {
    return true
  }
}

/**
 * The overlay's view of a dictation. Main owns the microphone, the audio, and
 * every session transition; this hook only mirrors main's events into UI state,
 * keeps the bounded level features main sends for the visualizer, and plays the
 * sound cues. It never opens capture.
 */
export const useTranscriptionV2 = (): V2TranscriptionState => {
  const [phase, setPhase] = useState<V2TranscriptionPhase>('hidden')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [appInfo, setAppInfo] = useState<StartRecordingPayload>(null)
  const [message, setMessage] = useState<Pick<
    SessionMessagePayload,
    'level' | 'text' | 'code'
  > | null>(null)

  const activeSessionIdRef = useRef<string | null>(null)
  const voiceFeaturesRef = useRef<VoiceFeatures>({ ...SILENT_VOICE_FEATURES })
  // Resolved once per session, on its first event, so every cue in that session follows
  // the same answer.
  const sessionSoundsRef = useRef<{ sessionId: string; enabled: Promise<boolean> } | null>(null)
  const playCue = useCallback((event: SessionSoundEvent, sessionId: string): void => {
    if (sessionSoundsRef.current?.sessionId !== sessionId) {
      sessionSoundsRef.current = { sessionId, enabled: readPlaySoundsSetting() }
    }
    void sessionSoundsRef.current.enabled.then((enabled) =>
      soundCues.play(event, sessionId, enabled)
    )
  }, [])
  // Main reports the device live as soon as it is, usually before the start event that
  // follows the foreground-app lookup; the payload waits here until that start arrives.
  const pendingLiveRef = useRef<SessionRecordingLivePayload | null>(null)

  const resetSessionUi = useCallback((): void => {
    activeSessionIdRef.current = null
    voiceFeaturesRef.current = { ...SILENT_VOICE_FEATURES }
    setSessionId(null)
    setStartedAt(null)
    setAppInfo(null)
    setMessage(null)
    setPhase('hidden')
  }, [])

  const handleStart = useCallback(
    (payload: SessionStartPayload): void => {
      if (activeSessionIdRef.current) return
      activeSessionIdRef.current = payload.sessionId
      setSessionId(payload.sessionId)
      setAppInfo(payload.appInfo)
      setStartedAt(null)
      setMessage(null)
      setPhase('starting')
      // Usually the device already went live and played the start cue; the scheduler
      // skips a repeat, so this only covers a start the live event has not preceded.
      playCue('start', payload.sessionId)
      const live = pendingLiveRef.current
      pendingLiveRef.current = null
      if (live?.sessionId === payload.sessionId) {
        setStartedAt(live.startedAt)
        setPhase('recording')
      }
    },
    [playCue]
  )

  const handleMessage = useCallback((payload: SessionMessagePayload): void => {
    if (activeSessionIdRef.current !== null && activeSessionIdRef.current !== payload.sessionId) {
      return
    }
    activeSessionIdRef.current = payload.sessionId
    setSessionId(payload.sessionId)
    setMessage({ level: payload.level, text: payload.text, code: payload.code })
    setPhase('error')
  }, [])

  const handleRecordingLive = useCallback(
    (payload: SessionRecordingLivePayload): void => {
      // The earliest main-owned signal, so the start cue plays here.
      playCue('start', payload.sessionId)
      if (activeSessionIdRef.current !== payload.sessionId) {
        pendingLiveRef.current = payload
        return
      }
      setStartedAt(payload.startedAt)
      setPhase('recording')
    },
    [playCue]
  )

  const handleVoiceFeatures = useCallback((payload: SessionVoiceFeaturesPayload): void => {
    if (activeSessionIdRef.current !== payload.sessionId) return
    voiceFeaturesRef.current = payload.features
  }, [])

  const handleStop = useCallback(
    (payload: SessionStopPayload): void => {
      if (activeSessionIdRef.current !== payload.sessionId) return
      playCue('stop', payload.sessionId)
      voiceFeaturesRef.current = { ...SILENT_VOICE_FEATURES }
      setPhase('processing')
    },
    [playCue]
  )

  const handleCancel = useCallback(
    (payload: SessionCancelPayload): void => {
      if (pendingLiveRef.current?.sessionId === payload.sessionId) {
        // Cancelled after the device went live but before the start reached this
        // renderer: close the start cue's pair, there is nothing else to undo.
        pendingLiveRef.current = null
        playCue('cancel', payload.sessionId)
      }
      if (activeSessionIdRef.current !== payload.sessionId) return
      playCue('cancel', payload.sessionId)
      resetSessionUi()
    },
    [playCue, resetSessionUi]
  )

  const handleExit = useCallback(
    (payload: SessionExitPayload): void => {
      if (activeSessionIdRef.current !== payload.sessionId) return
      setPhase('exiting')
      setTimeout(() => {
        window.api.sendSessionExitComplete(payload)
        resetSessionUi()
      }, MOTION.exit)
    },
    [resetSessionUi]
  )

  const handleFinalizing = useCallback((payload: SessionExitPayload): void => {
    if (activeSessionIdRef.current !== payload.sessionId) return
    setPhase('finalizing')
  }, [])

  useEffect(() => {
    const disposers = [
      window.api.onSessionStart(handleStart),
      window.api.onSessionRecordingLive(handleRecordingLive),
      window.api.onSessionVoiceFeatures(handleVoiceFeatures),
      window.api.onSessionStop(handleStop),
      window.api.onSessionCancel(handleCancel),
      window.api.onSessionFinalizing(handleFinalizing),
      window.api.onSessionExitRequest(handleExit),
      window.api.onSessionMessage(handleMessage)
    ]
    return () => disposers.forEach((dispose) => dispose())
  }, [
    handleCancel,
    handleExit,
    handleFinalizing,
    handleMessage,
    handleRecordingLive,
    handleStart,
    handleStop,
    handleVoiceFeatures
  ])

  // Main holds every session event until this one-time handshake; the listeners above are
  // registered by the time this effect runs, so nothing sent afterwards is missed.
  useEffect(() => {
    window.api.sendOverlayV2Ready()
  }, [])

  return {
    phase,
    sessionId,
    startedAt,
    appInfo,
    message,
    voiceFeaturesRef
  }
}
