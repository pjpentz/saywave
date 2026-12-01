import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'

import { DEFAULT_OPENAI_REFINEMENT_MODEL, OPENAI_REFINEMENT_MODELS } from '@common/constants'
import { isOverlayRecordingLayout, type OverlayRect } from '@common/overlayGeometry'
import { SettingsKeys } from '@common/ipcEvents'
import type { Prompt } from '@common/types/prompts'
import type { OverlayAppView } from '@common/types/overlayMenu'
import { formatAcceleratorLabel } from '@common/shortcutCapture'
import { DEFAULT_SHORTCUT_VALUES } from '@common/types/shortcuts'
import {
  initialOverlayUiState,
  reduceOverlayUiState,
  type OverlayMenu
} from '@common/types/overlayUiState'
import {
  DEFAULT_VISUALIZER_PALETTE_ID,
  DEFAULT_VISUALIZER_STYLE_ID,
  isVisualizerPaletteId,
  isVisualizerStyleId,
  type VisualizerPaletteId,
  type VisualizerStyleId
} from '@common/types/visualizer'

import { useOverlayHover } from '../../hooks/useOverlayHover'
import { useTheme } from '../../hooks/useTheme'
import { useTranscriptionV2 } from '../../hooks/useTranscriptionV2'
import { useRecordingLimit } from '../../hooks/useRecordingLimit'
import { unwrapSettingValue } from '../../hooks/settingValue'
import RecordingLimitNotice from './RecordingLimitNotice'
import AppearanceMenuContent from './AppearanceMenuContent'
import MenuPopover from './MenuPopover'
import MoreOptionsMenu from './MoreOptionsMenu'
import RecordingPill from './RecordingPill'
import RefinementMenuContent from './RefinementMenuContent'
import TranscriptionMessageCard from './TranscriptionMessageCard'
import {
  getTransformCapability,
  isTransformCapabilityAvailable,
  type TransformCapability
} from './transformAvailability'
import { resolveDisplayedPromptId } from './promptSelection'

const TranscriptionWindowV2: React.FC = () => {
  const transcription = useTranscriptionV2()
  const transcriptionPhase = transcription.phase
  const transcriptionSessionId = transcription.sessionId
  const { interactive, reconcileInteractive } = useOverlayHover()
  const [themePreference, setThemePreference, effectiveTheme] = useTheme()
  const [uiState, dispatch] = useReducer(reduceOverlayUiState, undefined, () =>
    initialOverlayUiState()
  )
  const [visualizerStyle, setVisualizerStyle] = useState<VisualizerStyleId>(
    DEFAULT_VISUALIZER_STYLE_ID
  )
  const [visualizerPalette, setVisualizerPalette] = useState<VisualizerPaletteId>(
    DEFAULT_VISUALIZER_PALETTE_ID
  )
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [transformCapability, setTransformCapability] = useState<TransformCapability>({
    openAiConfigured: false
  })
  const [userSelectedPromptId, setUserSelectedPromptId] = useState<string | null>(null)
  const [hasManualPromptOverride, setHasManualPromptOverride] = useState(false)
  // Distinguishes the two entry points for the refinement menu: the More Options row
  // (which returns to 'more' via a back arrow) versus the pill's transform chip
  // (which has no prior menu to return to, so it renders without a back arrow).
  const [refinementMenuShowBack, setRefinementMenuShowBack] = useState(false)
  // Derived from the shipped defaults rather than written out, so the first
  // paint before the snapshot arrives cannot drift from the real notation.
  const [cancelShortcut, setCancelShortcut] = useState(
    formatAcceleratorLabel(DEFAULT_SHORTCUT_VALUES.cancel)
  )
  const [insertShortcut, setInsertShortcut] = useState(
    formatAcceleratorLabel(DEFAULT_SHORTCUT_VALUES.stopInsert)
  )
  const [reviewShortcut, setReviewShortcut] = useState(
    formatAcceleratorLabel(DEFAULT_SHORTCUT_VALUES.stopReview)
  )
  const transformRefreshGenerationRef = useRef(0)
  const promptsRefreshGenerationRef = useRef(0)

  // This persistent window outlives every Settings edit, so a transform binding saved
  // mid-session would stay invisible to app matching until relaunch if the list were
  // only fetched at mount. Re-read it at each session boundary, the moment matching
  // actually consumes it.
  const refreshPrompts = useCallback(async (): Promise<void> => {
    const generation = ++promptsRefreshGenerationRef.current
    try {
      const promptsResult = await window.api.getPrompts()
      if (generation !== promptsRefreshGenerationRef.current) return
      if (Array.isArray(promptsResult.data)) setPrompts(promptsResult.data as Prompt[])
    } catch {
      // The previous list keeps rendering; the next session boundary retries.
      console.error('[OverlayV2] Failed to refresh the transforms list')
    }
  }, [])

  const refreshTransformsAvailability = useCallback(async (): Promise<void> => {
    const generation = ++transformRefreshGenerationRef.current
    // The overlay fails closed while provider metadata is refreshed for a new
    // session; a stale previous-session capability must never flash controls.
    setTransformCapability({ openAiConfigured: false })
    try {
      const readiness = await window.api.getReadiness('review')
      if (generation !== transformRefreshGenerationRef.current) return
      setTransformCapability(getTransformCapability(readiness.openAiKeyStatus))
    } catch {
      if (generation !== transformRefreshGenerationRef.current) return
      setTransformCapability({ openAiConfigured: false })
    }
  }, [])

  useEffect(() => {
    let disposed = false
    void (async () => {
      const [layoutResult, styleResult, paletteResult, promptResult, promptsResult] =
        await Promise.all([
          window.api.getSetting(SettingsKeys.OVERLAY_RECORDING_LAYOUT),
          window.api.getSetting(SettingsKeys.VISUALIZER_STYLE),
          window.api.getSetting(SettingsKeys.VISUALIZER_PALETTE),
          window.api.getSetting(SettingsKeys.USER_SELECTED_PROMPT_ID),
          window.api.getPrompts()
        ])
      if (disposed) return

      const layout = unwrapSettingValue(layoutResult)
      const style = unwrapSettingValue(styleResult)
      const palette = unwrapSettingValue(paletteResult)
      const promptId = unwrapSettingValue(promptResult)
      if (isOverlayRecordingLayout(layout)) dispatch({ type: 'initialize-layout', layout })
      if (isVisualizerStyleId(style)) setVisualizerStyle(style)
      if (isVisualizerPaletteId(palette)) setVisualizerPalette(palette)
      if (promptId === null || typeof promptId === 'string') setUserSelectedPromptId(promptId)
      if (Array.isArray(promptsResult.data)) setPrompts(promptsResult.data as Prompt[])
    })().catch(() => console.error('[OverlayV2] Failed to load menu preferences'))
    return () => {
      disposed = true
    }
  }, [])

  useEffect(() => {
    const applyShortcuts = (
      snapshot: Awaited<ReturnType<typeof window.api.getSettingsShortcuts>>
    ): void => {
      const accelerator = (action: 'stop-insert' | 'stop-review' | 'cancel'): string | null =>
        snapshot.bindings.find((binding) => binding.action === action)?.accelerator ?? null
      const cancel = accelerator('cancel')
      const insert = accelerator('stop-insert')
      const review = accelerator('stop-review')
      if (cancel) setCancelShortcut(formatAcceleratorLabel(cancel))
      if (insert) setInsertShortcut(formatAcceleratorLabel(insert))
      if (review) setReviewShortcut(formatAcceleratorLabel(review))
    }
    void window.api
      .getSettingsShortcuts()
      .then(applyShortcuts)
      .catch(() => console.error('[OverlayV2] Failed to load keyboard shortcuts'))
    return window.api.onSettingsShortcutsChanged(applyShortcuts)
  }, [])

  useEffect(() => {
    void refreshTransformsAvailability()
    void refreshPrompts()
    return () => {
      transformRefreshGenerationRef.current += 1
    }
  }, [refreshTransformsAvailability, refreshPrompts, transcriptionSessionId])

  useEffect(() => {
    if (!transcriptionSessionId || transcriptionPhase === 'hidden') {
      dispatch({ type: 'session-hidden', sessionId: transcriptionSessionId ?? undefined })
      return
    }
    if (transcriptionPhase === 'starting' || transcriptionPhase === 'recording') {
      dispatch({ type: 'session-recording', sessionId: transcriptionSessionId })
    } else if (transcriptionPhase === 'processing' || transcriptionPhase === 'finalizing') {
      dispatch({ type: 'session-processing', sessionId: transcriptionSessionId })
    } else if (transcriptionPhase === 'error' && transcription.message) {
      dispatch({
        type: 'message',
        sessionId: transcriptionSessionId,
        level: transcription.message.level,
        text: transcription.message.text,
        code: transcription.message.code
      })
    }
  }, [transcription.message, transcriptionPhase, transcriptionSessionId])

  useEffect(() => {
    setHasManualPromptOverride(false)
  }, [transcription.appInfo?.bundleId, transcription.sessionId])

  const displayedPromptId = useMemo(
    () =>
      resolveDisplayedPromptId(
        prompts,
        transcription.appInfo?.bundleId,
        hasManualPromptOverride,
        userSelectedPromptId
      ),
    [hasManualPromptOverride, prompts, transcription.appInfo, userSelectedPromptId]
  )

  useEffect(() => {
    void window.api.setActiveTranscriptionPrompt(displayedPromptId).catch(() => {
      console.error('[OverlayV2] Failed to set active refinement')
    })
  }, [displayedPromptId])

  useEffect(() => {
    if (
      transcription.sessionId &&
      (uiState.kind === 'recording' || uiState.kind === 'processing')
    ) {
      dispatch({ type: 'hover', sessionId: transcription.sessionId, hover: interactive })
    }
  }, [interactive, transcription.sessionId, uiState.kind])

  const renderedLayout = uiState.layout

  useEffect(() => {
    window.api.setOverlayV2Layout(renderedLayout)
  }, [renderedLayout])

  const active = uiState.kind === 'recording' || uiState.kind === 'processing'
  const transformsAvailable = isTransformCapabilityAvailable(transformCapability)
  const activeMenu = active ? uiState.menu : null
  const visibleMenu = activeMenu === 'refinement' && !transformsAvailable ? null : activeMenu
  const previousMenuRef = useRef<OverlayMenu>(null)
  const selectedPrompt = prompts.find((prompt) => prompt.id === displayedPromptId)
  const refinementLabel =
    displayedPromptId === null ? 'No transform' : (selectedPrompt?.name ?? 'No transform')
  // The model is a per-transform setting managed on the Transforms page. Visible overlay
  // labels never show it — it cannot be changed mid-dictation — but the chip's hover
  // tooltip carries it as read-only detail about what the transform will run with.
  const selectedPromptModelId = selectedPrompt?.model ?? DEFAULT_OPENAI_REFINEMENT_MODEL
  const selectedPromptModelLabel =
    OPENAI_REFINEMENT_MODELS.find((model) => model.id === selectedPromptModelId)?.label ??
    selectedPromptModelId
  const refinementTooltip = selectedPrompt
    ? `${refinementLabel} (${selectedPromptModelLabel})`
    : refinementLabel

  const setMenu = useCallback(
    (menu: OverlayMenu): void => {
      if (menu === 'refinement' && !transformsAvailable) return
      if (!transcription.sessionId) return
      dispatch({ type: 'menu', sessionId: transcription.sessionId, menu })
    },
    [transcription.sessionId, transformsAvailable]
  )

  useEffect(() => {
    if (activeMenu === 'refinement' && !transformsAvailable) setMenu(null)
  }, [activeMenu, setMenu, transformsAvailable])

  useEffect(() => {
    const previousMenu = previousMenuRef.current
    previousMenuRef.current = visibleMenu
    if (
      previousMenu === null ||
      visibleMenu !== null ||
      !transcription.sessionId ||
      (uiState.kind !== 'recording' && uiState.kind !== 'processing')
    ) {
      return
    }
    const next = reconcileInteractive()
    dispatch({ type: 'hover', sessionId: transcription.sessionId, hover: next })
  }, [reconcileInteractive, transcription.sessionId, uiState.kind, visibleMenu])

  const toggleMenu = useCallback(
    (menu: Exclude<OverlayMenu, null>): void => setMenu(visibleMenu === menu ? null : menu),
    [setMenu, visibleMenu]
  )

  useEffect(() => {
    if (!transcription.sessionId) return
    window.api.setOverlayV2MenuState({
      sessionId: transcription.sessionId,
      menu: visibleMenu,
      bounds: null
    })
  }, [transcription.sessionId, visibleMenu])

  useEffect(
    () =>
      window.api.onOverlayV2CloseMenu((payload) => {
        if (payload.sessionId === transcription.sessionId) setMenu(null)
      }),
    [setMenu, transcription.sessionId]
  )

  const handleMenuBounds = useCallback(
    (bounds: OverlayRect): void => {
      if (!transcription.sessionId || !visibleMenu) return
      window.api.setOverlayV2MenuState({
        sessionId: transcription.sessionId,
        menu: visibleMenu,
        bounds
      })
    },
    [transcription.sessionId, visibleMenu]
  )

  const handlePromptChange = useCallback((promptId: string | null): void => {
    setUserSelectedPromptId(promptId)
    setHasManualPromptOverride(true)
    void Promise.all([
      window.api.setUserPromptSelection(promptId),
      window.api.setActiveTranscriptionPrompt(promptId)
    ]).catch(() => console.error('[OverlayV2] Failed to persist refinement'))
  }, [])

  const handleStyleChange = useCallback((style: VisualizerStyleId): void => {
    setVisualizerStyle(style)
    void window.api.setSetting(SettingsKeys.VISUALIZER_STYLE, style)
  }, [])

  const handlePaletteChange = useCallback((palette: VisualizerPaletteId): void => {
    setVisualizerPalette(palette)
    void window.api.setSetting(SettingsKeys.VISUALIZER_PALETTE, palette)
  }, [])

  const handleToggleLayout = useCallback((): void => {
    if (!transcription.sessionId) return
    const layout = renderedLayout === 'expanded' ? 'collapsed' : 'expanded'
    dispatch({ type: 'user-layout', sessionId: transcription.sessionId, layout })
    setMenu(null)
    void window.api.setSetting(SettingsKeys.OVERLAY_RECORDING_LAYOUT, layout)
  }, [renderedLayout, setMenu, transcription.sessionId])

  const sendSessionAction = useCallback(
    (action: 'insert' | 'review' | 'cancel'): void => {
      if (!transcription.sessionId) return
      setMenu(null)
      window.api.sendOverlayV2SessionAction({ sessionId: transcription.sessionId, action })
    },
    [setMenu, transcription.sessionId]
  )

  /**
   * The self-stop reuses the Stop & Review action exactly: same payload, same
   * main-side authorization, same single mutual-exclusion point. A recording that
   * reaches its own limit is therefore processed and opened in Review rather than
   * discarded, and it cannot race a user stop — main accepts only the first.
   */
  const limitStage = useRecordingLimit({
    startedAt: transcription.startedAt,
    sessionId: transcription.sessionId,
    active: transcription.phase === 'recording',
    onLimitReached: () => sendSessionAction('review')
  })

  const openAppView = useCallback(
    (view: OverlayAppView): void => {
      if (!transcription.sessionId) return
      window.api.openOverlayAppView(transcription.sessionId, view)
    },
    [transcription.sessionId]
  )

  const menuContent = activeMenu ? (
    activeMenu === 'more' ? (
      <MoreOptionsMenu
        layout={renderedLayout}
        refinementSummary={refinementLabel}
        transformsAvailable={transformsAvailable}
        insertShortcut={insertShortcut}
        reviewShortcut={reviewShortcut}
        cancelShortcut={cancelShortcut}
        onInsert={() => sendSessionAction('insert')}
        onReview={() => sendSessionAction('review')}
        onRefinement={() => {
          setRefinementMenuShowBack(true)
          setMenu('refinement')
        }}
        onTransformsPage={() => openAppView('transforms')}
        onAppearance={() => setMenu('appearance')}
        onHistory={() => openAppView('history')}
        onSettings={() => openAppView('settings')}
        onToggleLayout={handleToggleLayout}
        onCancel={() => sendSessionAction('cancel')}
      />
    ) : activeMenu === 'refinement' ? (
      <RefinementMenuContent
        prompts={prompts}
        selectedPromptId={displayedPromptId}
        showBack={refinementMenuShowBack}
        onBack={() => setMenu('more')}
        onPromptChange={handlePromptChange}
      />
    ) : (
      <AppearanceMenuContent
        layout={renderedLayout}
        themePreference={themePreference}
        effectiveTheme={effectiveTheme}
        styleId={visualizerStyle}
        paletteId={visualizerPalette}
        onBack={() => setMenu('more')}
        onThemeChange={setThemePreference}
        onStyleChange={handleStyleChange}
        onPaletteChange={handlePaletteChange}
      />
    )
  ) : null

  return (
    <main className="overlay-root relative h-screen w-screen overflow-hidden bg-transparent">
      {active && transcription.sessionId && (
        <>
          {limitStage !== 'normal' && transcription.phase === 'recording' && (
            <RecordingLimitNotice layout={renderedLayout} />
          )}
          <RecordingPill
            limitStage={limitStage}
            sessionId={transcription.sessionId}
            phase={transcription.phase}
            layout={renderedLayout}
            hovered={uiState.hover}
            startedAt={transcription.startedAt}
            voiceFeaturesRef={transcription.voiceFeaturesRef}
            styleId={visualizerStyle}
            paletteId={visualizerPalette}
            theme={effectiveTheme}
            refinementLabel={refinementLabel}
            modelLabel={selectedPrompt ? selectedPromptModelLabel : null}
            refinementTooltip={refinementTooltip}
            transformsAvailable={transformsAvailable}
            cancelShortcut={cancelShortcut}
            insertShortcut={insertShortcut}
            reviewShortcut={reviewShortcut}
            onCancel={() => sendSessionAction('cancel')}
            onInsert={() => sendSessionAction('insert')}
            onReview={() => sendSessionAction('review')}
            onMore={() => toggleMenu('more')}
            onRefinement={() => {
              setRefinementMenuShowBack(false)
              toggleMenu('refinement')
            }}
          />
          {visibleMenu && menuContent && (
            <MenuPopover
              menu={visibleMenu}
              layout={renderedLayout}
              onClose={() => setMenu(null)}
              onBoundsChange={handleMenuBounds}
              promptCount={prompts.length}
              transformsAvailable={transformsAvailable}
            >
              {menuContent}
            </MenuPopover>
          )}
        </>
      )}
      {uiState.kind === 'message' && (
        <TranscriptionMessageCard
          sessionId={uiState.sessionId}
          layout={uiState.layout}
          level={uiState.level}
          text={uiState.text}
          code={uiState.code}
          onDismiss={() =>
            window.api.sendOverlayV2MessageAction({
              sessionId: uiState.sessionId,
              action: 'dismiss'
            })
          }
          onRetry={() =>
            window.api.sendOverlayV2MessageAction({
              sessionId: uiState.sessionId,
              action: 'retry'
            })
          }
        />
      )}
    </main>
  )
}

export default TranscriptionWindowV2
