import {
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { Check, LockKeyhole, Mic, PersonStanding, RotateCcw } from 'lucide-react'

import { PRODUCT_NAME } from '@common/product'
import { captureShortcut } from '@common/shortcutCapture'
import { isStartShortcutBlocked } from '@common/types/shortcuts'
import type {
  OnboardingLiveProbeSnapshot,
  OnboardingScreen,
  OnboardingTryEvent,
  OnboardingTryMode,
  OnboardingWhisperModelId
} from '@common/types/onboarding'

import VisualizerCanvas from '../../components/functional/visualizer/VisualizerCanvas'
import { useTheme } from '../../hooks/useTheme'

import {
  branchForSnapshot,
  mergeModelJob,
  shortcutDisplayLabel,
  type OnboardingTryPhase,
  type OnboardingCopyState,
  canContinue,
  defaultTryMode,
  entryScreenForSnapshot,
  installedModelCount,
  MODEL_PRESENTATION,
  modelJobFor,
  nextScreen,
  previousScreen,
  resolveOnboardingKeyboardAction,
  type OnboardingBranch
} from './onboardingWizard'
import { OnboardingFooter, OnboardingFrame } from './OnboardingFrame'
import { OnboardingLevelMeter } from './OnboardingLevelMeter'
import { OnboardingModelCard } from './OnboardingModelCard'
import { OnboardingTryScreen } from './OnboardingTryScreen'
import { useMicrophoneMeter } from './useMicrophoneMeter'
import './GettingStartedPage.css'

type KeyPhase = 'idle' | 'validating' | 'accepted' | 'error'

const EMPTY_SNAPSHOT_MESSAGE = `Setup status could not be loaded. Reopen ${PRODUCT_NAME} and try again.`

/**
 * Fraction of dictation tape speed for the intro band. The intro shows the
 * product's own visualizer at rest, so it drifts at roughly an eighth of the
 * pace a take scrolls at — recognisably the same instrument, visibly calm.
 */
const INTRO_TAPE_SPEED = 0.12

/**
 * The band under the traffic lights is the real Classic dictation tape,
 * rendered by the app's own visualizer against its deterministic simulated
 * voice loop. Nothing about the drawing is re-derived here.
 */
const IntroVisualizer: FC = () => {
  const [, , theme] = useTheme()
  return (
    <div className="onboarding-visualizer" aria-hidden="true">
      <VisualizerCanvas
        className="onboarding-visualizer-canvas"
        styleId="classicTape"
        paletteId="infrared"
        theme={theme}
        preview
        speed={INTRO_TAPE_SPEED}
        presentation="tape"
      />
    </div>
  )
}

const GettingStartedPage: FC = () => {
  const [snapshot, setSnapshot] = useState<OnboardingLiveProbeSnapshot | null>(null)
  const [screen, setScreen] = useState<OnboardingScreen>('intro')
  const [branch, setBranch] = useState<OnboardingBranch>('openai')
  const [apiKey, setApiKey] = useState('')
  // This exists only for the current onboarding window. It lets the user
  // recognize the key they just saved without retaining the key itself.
  const [acceptedKeyHint, setAcceptedKeyHint] = useState('sk-…••••')
  const [keyPhase, setKeyPhase] = useState<KeyPhase>('idle')
  const [keyError, setKeyError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [permissionFlash, setPermissionFlash] = useState(false)
  const [micRestarting, setMicRestarting] = useState(false)
  const [tryMode, setTryMode] = useState<OnboardingTryMode>('insert')
  const [tryPhase, setTryPhase] = useState<OnboardingTryPhase>('arming')
  const [tryText, setTryText] = useState('')
  const [typedText, setTypedText] = useState('')
  const [tryError, setTryError] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<OnboardingCopyState>('idle')
  const [capturingHotkey, setCapturingHotkey] = useState(false)
  const [hotkeyError, setHotkeyError] = useState<string | null>(null)
  const [finishing, setFinishing] = useState(false)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const keyInputRef = useRef<HTMLInputElement>(null)
  const targetRef = useRef<HTMLDivElement>(null)
  const typingTimerRef = useRef<number | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const armedKeyRef = useRef<string | null>(null)
  const microphoneStartInFlightRef = useRef(false)
  const mountedRef = useRef(true)
  const microphone = useMicrophoneMeter(screen === 'microphone')
  const startMicrophone = microphone.start

  const restartMicrophone = useCallback(async (): Promise<void> => {
    if (microphoneStartInFlightRef.current) return
    microphoneStartInFlightRef.current = true
    setMicRestarting(true)
    try {
      await startMicrophone()
    } finally {
      microphoneStartInFlightRef.current = false
      if (mountedRef.current) setMicRestarting(false)
    }
  }, [startMicrophone])

  const refreshSnapshot = useCallback(async (): Promise<OnboardingLiveProbeSnapshot | null> => {
    try {
      const next = await window.api.getOnboardingSnapshot()
      if (mountedRef.current) setSnapshot(next)
      return next
    } catch {
      if (mountedRef.current) setActionError(EMPTY_SNAPSHOT_MESSAGE)
      return null
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void refreshSnapshot().then((next) => {
      if (!next || next.entry.disposition === 'closed') return
      setScreen(entryScreenForSnapshot(next))
      setBranch(branchForSnapshot(next) ?? 'openai')
      setKeyPhase(next.transcription.state === 'openai-key-ready' ? 'accepted' : 'idle')
    })
    const removeSnapshot = window.api.onOnboardingSnapshotChanged((next) => setSnapshot(next))
    const removeModel = window.api.onOnboardingModelJobChanged((job) => {
      setSnapshot((current) => (current ? mergeModelJob(current, job) : current))
    })
    return () => {
      mountedRef.current = false
      removeSnapshot()
      removeModel()
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      void window.api.disarmOnboardingTry().catch(() => undefined)
    }
  }, [refreshSnapshot])

  useEffect(() => {
    void window.api.setOnboardingWindowHeight(screen === 'intro' ? 'intro' : 'interior')
  }, [screen])

  useEffect(() => {
    const handleFocus = async (): Promise<void> => {
      const before = snapshot?.permissions
      const next = await refreshSnapshot()
      if (!next) return
      const landed =
        screen === 'microphone'
          ? before?.microphone !== 'granted' && next.permissions.microphone === 'granted'
          : screen === 'text-insertion' &&
            before?.accessibility !== 'ready' &&
            next.permissions.accessibility === 'ready'
      if (landed) {
        setPermissionFlash(true)
        window.setTimeout(() => setPermissionFlash(false), 650)
      }
      if (screen === 'microphone' && next.permissions.microphone === 'granted') {
        await restartMicrophone()
      }
    }
    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [refreshSnapshot, restartMicrophone, screen, snapshot?.permissions])

  useEffect(() => {
    if (
      screen === 'microphone' &&
      microphone.state === 'idle' &&
      (snapshot?.permissions.microphone === 'granted' || microphone.provedThisSession)
    ) {
      void restartMicrophone()
    }
  }, [
    microphone.state,
    microphone.provedThisSession,
    restartMicrophone,
    screen,
    snapshot?.permissions.microphone
  ])

  const continueEnabled = snapshot
    ? canContinue({
        screen,
        branch,
        snapshot,
        apiKeyAccepted: keyPhase === 'accepted',
        microphoneLive: microphone.state === 'live' || microphone.provedThisSession
      })
    : false

  const previousContinueRef = useRef(continueEnabled)
  useEffect(() => {
    if (!previousContinueRef.current && continueEnabled) primaryRef.current?.focus()
    previousContinueRef.current = continueEnabled
  }, [continueEnabled])

  useEffect(() => {
    if (screen === 'connect-openai' && keyPhase === 'idle') {
      keyInputRef.current?.focus()
      keyInputRef.current?.setSelectionRange(apiKey.length, apiKey.length)
    }
  }, [apiKey.length, keyPhase, screen])

  const stopTry = useCallback(async (): Promise<void> => {
    armedKeyRef.current = null
    try {
      await window.api.disarmOnboardingTry()
    } catch {
      // Leaving the screen still succeeds; the main process also tears down on window close.
    }
  }, [])

  const goBack = useCallback((): void => {
    if (screen === 'intro') return
    setActionError(null)
    setCopyState('idle')
    if (screen === 'try') void stopTry()
    setScreen(previousScreen(screen, branch))
  }, [branch, screen, stopTry])

  const validateKey = useCallback(async (): Promise<void> => {
    if (!apiKey.trim() || keyPhase === 'validating') return
    const submittedKey = apiKey.trim()
    setKeyPhase('validating')
    setKeyError(null)
    try {
      const result = await window.api.validateAndSaveOnboardingOpenAiKey(submittedKey)
      if (result.status === 'success') {
        setAcceptedKeyHint(submittedKey.length >= 4 ? `sk-…${submittedKey.slice(-4)}` : 'sk-…••••')
        setApiKey('')
        setKeyPhase('accepted')
        // Refresh readiness without keeping the submitted secret in this async
        // frame any longer than the validation/save request requires.
        void refreshSnapshot()
        primaryRef.current?.focus()
        return
      }
      setKeyPhase('error')
      // One taxonomy: main owns the sentence for each code so every surface reads the same.
      setKeyError(result.message)
      window.requestAnimationFrame(() => {
        keyInputRef.current?.focus()
        keyInputRef.current?.select()
      })
    } catch {
      setKeyPhase('error')
      setKeyError('The key could not be checked. It is still here—try again.')
    }
  }, [apiKey, keyPhase, refreshSnapshot])

  const continueForward = useCallback(async (): Promise<void> => {
    if (!snapshot) return
    setActionError(null)
    if (
      screen === 'connect-openai' &&
      keyPhase !== 'accepted' &&
      !snapshot.transcription.mayAdvance
    ) {
      await validateKey()
      return
    }
    if (screen === 'speech-to-text') {
      try {
        const next = await window.api.chooseOnboardingProvider(branch)
        setSnapshot(next)
      } catch {
        setActionError('That choice could not be saved. Try again.')
        return
      }
    }
    if (!continueEnabled) return
    setScreen(nextScreen(screen, branch))
  }, [branch, continueEnabled, keyPhase, screen, snapshot, validateKey])

  const installModel = useCallback(async (modelId: OnboardingWhisperModelId): Promise<void> => {
    setActionError(null)
    try {
      const result = await window.api.startOnboardingModelInstall(modelId)
      if (result.status === 'accepted') {
        setSnapshot((current) => (current ? mergeModelJob(current, result.job) : current))
        return
      }
      setActionError(result.message)
    } catch {
      setActionError('The model install could not start. Check your connection and retry.')
    }
  }, [])

  const cancelModelInstall = useCallback(
    async (modelId: OnboardingWhisperModelId): Promise<void> => {
      setActionError(null)
      try {
        const result = await window.api.cancelModelDownload(modelId)
        if (result.status === 'error') setActionError(result.message ?? null)
      } catch {
        // The job snapshot remains authoritative if the request races its terminal update.
      }
    },
    []
  )

  const requestMicrophone = useCallback(async (): Promise<void> => {
    setActionError(null)
    await restartMicrophone()
    await refreshSnapshot()
  }, [refreshSnapshot, restartMicrophone])

  const openPermissionSettings = useCallback(
    async (kind: 'microphone' | 'accessibility'): Promise<void> => {
      setActionError(null)
      try {
        const result = await window.api.openOnboardingPermissionSettings(kind)
        if (result.status === 'error') {
          setActionError(result.message ?? 'System Settings could not be opened.')
        }
      } catch {
        setActionError('System Settings could not be opened. Open Privacy & Security manually.')
      }
    },
    []
  )

  const relaunchForAccessibility = useCallback(async (): Promise<void> => {
    setActionError(null)
    try {
      const result = await window.api.relaunchForAccessibility()
      if (result.status === 'error') setActionError(result.message ?? 'Relaunch could not start.')
    } catch {
      setActionError(`Relaunch could not start. Quit and reopen ${PRODUCT_NAME} manually.`)
    }
  }, [])

  const enterTry = useCallback((): void => {
    if (!snapshot) return
    setTryMode(defaultTryMode(snapshot))
    setTryPhase('arming')
    setTryText('')
    setTypedText('')
    setTryError(null)
    setCopyState('idle')
    setScreen('try')
  }, [snapshot])

  useEffect(() => {
    if (screen !== 'try') return
    const armKey = `${tryMode}:${snapshot?.transcription.selectedModelId ?? 'cloud'}`
    if (armedKeyRef.current === armKey) return
    armedKeyRef.current = armKey
    setTryPhase('arming')
    void window.api
      .armOnboardingTry(tryMode)
      .then((result) => {
        if (result.status === 'armed') setTryPhase('armed')
        else if (result.status === 'waiting-for-model') setTryPhase('waiting-for-model')
        else {
          setTryPhase('error')
          setTryError(result.message)
        }
      })
      .catch(() => {
        setTryPhase('error')
        setTryError('The practice session could not be armed. You can retry or finish setup.')
      })
  }, [screen, snapshot?.transcription.selectedModelId, tryMode])

  const typeTryResult = useCallback((text: string): void => {
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
    setTryText(text)
    setTypedText('')
    setTryPhase('typing')
    let index = 0
    const tick = (): void => {
      index = Math.min(text.length, index + Math.max(1, Math.ceil(text.length / 32)))
      setTypedText(text.slice(0, index))
      if (index >= text.length) {
        setTryPhase('success')
        primaryRef.current?.focus()
        return
      }
      typingTimerRef.current = window.setTimeout(tick, 22)
    }
    tick()
  }, [])

  useEffect(() => {
    const handleTryEvent = (event: OnboardingTryEvent): void => {
      if (screen !== 'try') return
      switch (event.type) {
        case 'arm-changed':
          setTryPhase(
            event.state === 'waiting-for-model'
              ? 'waiting-for-model'
              : event.state === 'armed'
                ? 'armed'
                : 'arming'
          )
          break
        case 'pipeline-phase':
          setTryPhase(event.phase)
          break
        case 'succeeded':
          typeTryResult(event.text)
          break
        case 'failed':
          setTryPhase('error')
          setTryError(event.message)
          break
        case 'cancelled':
          setTryPhase('armed')
          break
      }
    }
    return window.api.onOnboardingTryEvent(handleTryEvent)
  }, [screen, typeTryResult])

  useEffect(() => {
    if (
      screen === 'try' &&
      tryMode === 'insert' &&
      ['armed', 'starting', 'listening', 'transcribing', 'finalizing', 'typing'].includes(tryPhase)
    ) {
      targetRef.current?.focus({ preventScroll: true })
    }
  }, [screen, tryMode, tryPhase])

  const retryTry = useCallback(async (): Promise<void> => {
    setTryError(null)
    setTryPhase('arming')
    try {
      const result = await window.api.retryOnboardingTry()
      if (result.status === 'armed') setTryPhase('armed')
      else if (result.status === 'waiting-for-model') setTryPhase('waiting-for-model')
      else {
        setTryPhase('error')
        setTryError(result.message)
      }
    } catch {
      setTryPhase('error')
      setTryError('Retry could not start. You can still finish setup.')
    }
  }, [])

  const cancelTryInPlace = useCallback(async (): Promise<void> => {
    armedKeyRef.current = null
    setTryError(null)
    setTryPhase('arming')
    try {
      const cancelled = await window.api.disarmOnboardingTry()
      if (cancelled.status === 'error') {
        setTryPhase('error')
        setTryError('Couldn’t cancel the practice dictation')
        return
      }
      const result = await window.api.armOnboardingTry(tryMode)
      if (result.status === 'armed') setTryPhase('armed')
      else if (result.status === 'waiting-for-model') setTryPhase('waiting-for-model')
      else {
        setTryPhase('error')
        setTryError(result.message)
      }
    } catch {
      setTryPhase('error')
      setTryError('Couldn’t cancel the practice dictation')
    }
  }, [tryMode])

  const copyTryText = useCallback(async (): Promise<void> => {
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    try {
      const result = await window.api.copyOnboardingText(tryText)
      if (result.status !== 'success') {
        setCopyState('unavailable')
        return
      }
      setCopyState('copied')
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null
        setCopyState('idle')
      }, 1_200)
    } catch {
      setCopyState('unavailable')
    }
  }, [tryText])

  const complete = useCallback(async (): Promise<void> => {
    if (finishing) return
    setFinishing(true)
    setActionError(null)
    try {
      const result = await window.api.completeOnboarding()
      if (result.status === 'error') {
        setActionError(result.message)
        setFinishing(false)
      }
    } catch {
      setActionError('Setup could not be finished. Try again.')
      setFinishing(false)
    }
  }, [finishing])

  const finishHotkeyCapture = useCallback(
    async (event: ReactKeyboardEvent<HTMLButtonElement>): Promise<void> => {
      if (!capturingHotkey) return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        setCapturingHotkey(false)
        return
      }
      const captureResult = captureShortcut(event.nativeEvent)
      if (captureResult.status !== 'complete') return
      setCapturingHotkey(false)
      try {
        const result = await window.api.rebindOnboardingStartHotkey(captureResult.accelerator)
        if (result.status === 'success') {
          setSnapshot((current) => (current ? { ...current, hotkeys: result.hotkeys } : current))
          setHotkeyError(null)
        } else {
          setHotkeyError(result.message)
        }
      } catch {
        setHotkeyError('That shortcut could not be registered. Try another combination.')
      }
    },
    [capturingHotkey]
  )

  const handleWindowKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return
      const action = resolveOnboardingKeyboardAction({
        key: event.key,
        screen,
        tryPhase,
        capturingHotkey
      })
      if (action === 'back') {
        event.preventDefault()
        goBack()
      } else if (action === 'primary') {
        event.preventDefault()
        if (!primaryRef.current?.disabled) primaryRef.current?.click()
      } else if (action === 'cancel-try') {
        event.preventDefault()
        void cancelTryInPlace()
      }
    },
    [cancelTryInPlace, capturingHotkey, goBack, screen, tryPhase]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleWindowKeyDown)
    return () => window.removeEventListener('keydown', handleWindowKeyDown)
  }, [handleWindowKeyDown])

  if (!snapshot) {
    return (
      <main className="onboarding-root">
        <div className="onboarding-loading" aria-label="Loading setup">
          <span className="onboarding-spinner" />
        </div>
      </main>
    )
  }

  const renderScreen = (): React.ReactNode => {
    if (screen === 'intro') {
      return (
        <div className="onboarding-screen" key="intro">
          <IntroVisualizer />
          <div className="onboarding-content onboarding-intro-content">
            <p className="onboarding-wordmark">{PRODUCT_NAME.toLowerCase()}</p>
            <p className="onboarding-tagline">Dictation for your Mac</p>
          </div>
          <OnboardingFooter
            primaryLabel="Set up"
            onPrimary={() => setScreen('speech-to-text')}
            primaryRef={primaryRef}
          />
        </div>
      )
    }

    if (screen === 'speech-to-text') {
      return (
        <OnboardingFrame
          title="Speech to text"
          subtitle="Choose where transcription runs"
          error={actionError}
          onBack={goBack}
          onPrimary={() => void continueForward()}
          primaryRef={primaryRef}
        >
          <div className="onboarding-rows" role="radiogroup" aria-label="Transcription provider">
            <ProviderOption
              selected={branch === 'openai'}
              title="OpenAI cloud"
              detail="Best accuracy, needs an OpenAI key"
              onClick={() => setBranch('openai')}
            />
            <ProviderOption
              selected={branch === 'local'}
              title="On this mac"
              detail="Private and offline, downloads a model"
              onClick={() => setBranch('local')}
            />
          </div>
        </OnboardingFrame>
      )
    }

    if (screen === 'connect-openai') {
      const accepted = keyPhase === 'accepted' || snapshot.transcription.mayAdvance
      const visibleKey = accepted ? acceptedKeyHint : apiKey
      return (
        <OnboardingFrame
          title="Connect OpenAI"
          subtitle="Transcription runs on OpenAI servers"
          error={actionError}
          onBack={goBack}
          onPrimary={() => void continueForward()}
          primaryDisabled={!apiKey.trim() && !accepted}
          primaryRef={primaryRef}
        >
          <div className="onboarding-key-section">
            <label className="onboarding-label" htmlFor="onboarding-openai-key">
              OpenAI API key
            </label>
            <div className="onboarding-key-wrap">
              <input
                id="onboarding-openai-key"
                className="onboarding-key-input"
                ref={keyInputRef}
                // Mask the secret while it is typed or pasted; once accepted, the field shows only
                // the "sk-…" hint, which is safe to display.
                type={accepted ? 'text' : 'password'}
                value={visibleKey}
                placeholder="sk-…"
                spellCheck={false}
                autoComplete="off"
                disabled={keyPhase === 'validating' || accepted}
                aria-invalid={keyPhase === 'error'}
                onChange={(event) => {
                  if (accepted) return
                  setApiKey(event.target.value)
                  setKeyPhase('idle')
                  setKeyError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    if (accepted) void continueForward()
                    else void validateKey()
                  }
                }}
              />
              <span className="onboarding-key-trail" aria-hidden="true">
                {keyPhase === 'validating' ? <span className="onboarding-spinner" /> : null}
                {accepted ? <Check size={16} /> : null}
              </span>
            </div>
            <div className="onboarding-caption">
              <LockKeyhole size={13} aria-hidden="true" />
              <span>
                {accepted
                  ? 'Key accepted · Saved to your keychain'
                  : keyPhase === 'validating'
                    ? 'Checking with OpenAI…'
                    : 'Saved to your keychain, sent only to OpenAI'}
              </span>
            </div>
            {keyError ? (
              <p className="onboarding-error" role="alert">
                {keyError}
              </p>
            ) : null}
          </div>
        </OnboardingFrame>
      )
    }

    if (screen === 'choose-model') {
      const manyInstalled = installedModelCount(snapshot.models.jobs) > 1
      return (
        <OnboardingFrame
          title="Choose a model"
          subtitle="OpenAI's Whisper model, runs locally"
          error={actionError}
          onBack={goBack}
          onPrimary={() => void continueForward()}
          primaryDisabled={!continueEnabled}
          primaryRef={primaryRef}
        >
          <div className="onboarding-rows">
            {MODEL_PRESENTATION.map((model) => (
              <OnboardingModelCard
                key={model.id}
                model={model}
                job={modelJobFor(snapshot.models.jobs, model.id)}
                showInUse={manyInstalled && snapshot.models.activeModelId === model.id}
                onInstall={() => void installModel(model.id)}
                onCancel={() => void cancelModelInstall(model.id)}
              />
            ))}
          </div>
        </OnboardingFrame>
      )
    }

    if (screen === 'microphone') {
      const live = microphone.state === 'live'
      const denied = microphone.state === 'denied' || snapshot.permissions.microphone === 'denied'
      const unavailable = microphone.state === 'unavailable'
      const resolved = live || (microphone.provedThisSession && !denied && !unavailable)
      // A prior live proof keeps the resolved shell stable while this window
      // reopens the stream; denied and unavailable results replace it.
      const checking =
        !live &&
        !denied &&
        !unavailable &&
        (micRestarting ||
          microphone.state === 'requesting' ||
          snapshot.permissions.microphone === 'granted' ||
          microphone.provedThisSession)
      return (
        <OnboardingFrame
          title="Microphone"
          subtitle="macOS permission"
          error={actionError}
          onBack={goBack}
          onPrimary={() => void continueForward()}
          primaryDisabled={!continueEnabled}
          primaryRef={primaryRef}
        >
          <div
            className={`onboarding-action-card ${permissionFlash ? 'onboarding-action-card-flash' : ''}`}
          >
            {resolved ? (
              <>
                <div className="onboarding-status-line w-full min-w-0">
                  <Check className="shrink-0" size={14} />
                  <span
                    className="min-w-0 flex-1 truncate"
                    title={microphone.deviceName ?? undefined}
                  >
                    {microphone.deviceName ?? 'Microphone on'}
                  </span>
                </div>
                <OnboardingLevelMeter level={microphone.level} />
              </>
            ) : checking ? (
              <>
                <div className="onboarding-status-line">
                  <span className="onboarding-spinner" /> Checking microphone…
                </div>
                <p className="onboarding-card-copy">
                  {PRODUCT_NAME} is restarting the live input check
                </p>
              </>
            ) : (
              <>
                {denied ? (
                  <button
                    className="onboarding-inline-action"
                    type="button"
                    onClick={() => void openPermissionSettings('microphone')}
                  >
                    Open Settings
                  </button>
                ) : (
                  <button
                    className="onboarding-inline-action"
                    type="button"
                    onClick={() => void requestMicrophone()}
                  >
                    <Mic size={16} /> {unavailable ? 'Try again' : 'Enable microphone'}
                  </button>
                )}
                {microphone.error ? (
                  <p className="onboarding-error" role="alert">
                    {microphone.error}
                  </p>
                ) : (
                  <p className="onboarding-card-copy">
                    {PRODUCT_NAME} records only while a dictation is running
                  </p>
                )}
              </>
            )}
          </div>
        </OnboardingFrame>
      )
    }

    if (screen === 'text-insertion') {
      const permission = snapshot.permissions.accessibility
      const ready = permission === 'ready'
      const relaunch = permission === 'relaunch-required'
      return (
        <OnboardingFrame
          title="Text insertion"
          subtitle="macOS permission"
          error={actionError}
          onBack={goBack}
          onPrimary={() => enterTry()}
          primaryDisabled={!ready}
          primaryRef={primaryRef}
        >
          <div
            className={`onboarding-action-card ${permissionFlash ? 'onboarding-action-card-flash' : ''}`}
          >
            {ready ? (
              <>
                <div className="onboarding-status-line">
                  <Check size={14} /> Insert on
                </div>
                <p className="onboarding-status-detail">
                  Picked up at once — nothing else to switch
                </p>
              </>
            ) : relaunch ? (
              <>
                <button
                  className="onboarding-inline-action"
                  type="button"
                  onClick={() => void relaunchForAccessibility()}
                >
                  <RotateCcw size={15} /> Relaunch to finish
                </button>
                <p className="onboarding-card-copy">
                  Accessibility is enabled. Relaunch once to finish connecting it
                </p>
              </>
            ) : (
              <>
                <button
                  className="onboarding-inline-action"
                  type="button"
                  onClick={() => void openPermissionSettings('accessibility')}
                >
                  <PersonStanding size={16} /> Open Accessibility settings
                </button>
                <p className="onboarding-card-copy">
                  {PRODUCT_NAME} types finished text wherever your cursor is
                </p>
              </>
            )}
          </div>
        </OnboardingFrame>
      )
    }

    return (
      <OnboardingTryScreen
        mode={tryMode}
        phase={tryPhase}
        snapshot={snapshot}
        typedText={typedText}
        fullText={tryText}
        error={tryError}
        actionError={actionError}
        copyState={copyState}
        targetRef={targetRef}
        primaryRef={primaryRef}
        finishing={finishing}
        capturingHotkey={capturingHotkey}
        hotkeyError={hotkeyError}
        onBack={goBack}
        onDone={() => void complete()}
        onRetry={() => void retryTry()}
        onStartCapture={() => setCapturingHotkey(true)}
        onCaptureKey={(event) => void finishHotkeyCapture(event)}
        onCopy={() => void copyTryText()}
      />
    )
  }

  return (
    <main className={`onboarding-root ${screen === 'intro' ? 'onboarding-intro' : ''}`}>
      <div className="onboarding-window">
        <div className="onboarding-drag-region" aria-hidden="true" />
        {renderScreen()}
        {isStartShortcutBlocked(snapshot.hotkeys) && screen !== 'try' ? (
          <div className="onboarding-hotkey-conflict" role="alert">
            <span>{shortcutDisplayLabel(snapshot, 'start')} is taken by another app</span>
            <button
              type="button"
              className="onboarding-inline-action"
              onClick={() => setCapturingHotkey(true)}
              onKeyDown={(event) => void finishHotkeyCapture(event)}
            >
              {capturingHotkey ? 'Press a shortcut…' : 'Rebind shortcut'}
            </button>
            {hotkeyError ? <span className="onboarding-error">{hotkeyError}</span> : null}
          </div>
        ) : null}
      </div>
    </main>
  )
}

const ProviderOption: FC<{
  selected: boolean
  title: string
  detail: string
  onClick: () => void
}> = ({ selected, title, detail, onClick }) => (
  <button
    className={`onboarding-option ${selected ? 'onboarding-option-selected' : ''}`}
    type="button"
    role="radio"
    aria-checked={selected}
    onClick={onClick}
  >
    <span className="onboarding-option-label">
      <span className="onboarding-option-title">{title}</span>
      <span className="onboarding-option-detail">{detail}</span>
    </span>
    <span className="onboarding-radio" aria-hidden="true" />
  </button>
)

export default GettingStartedPage
