import { app, clipboard, dialog, ipcMain, Menu, nativeTheme, session, shell } from 'electron'
import { electronApp } from '@electron-toolkit/utils'
import { join } from 'path'

// Feature Modules & Services
import { SettingsService } from './features/settings/SettingsService'
import { LocalHistoryRepository } from './features/history/HistoryRepository'
import { HistoryService } from './features/history/HistoryService'
import { TranscriptionService } from './features/transcription/TranscriptionService'
import type { TranscriptionWorkflowService } from './features/transcription/TranscriptionWorkflowService'
import { AudioService } from './features/transcription/AudioService'
import { AiProviderManager } from './features/settings/AiProviderManager'

// Core Services (Not feature-specific)
import { WindowManager } from './services/WindowManager'
import { TrayService } from './services/TrayService'
import { HotkeyService } from './services/HotkeyService'
import { electronGlobalShortcutPort } from './services/ElectronGlobalShortcutPort'
import { SecureStorageService } from './services/SecureStorageService'
import { AppDetectorService } from './services/AppDetectorService'
import { OverlayNativeHelperService } from './services/OverlayNativeHelperService'
import { installPermissionPolicy } from './services/PermissionPolicy'
import { ModelDownloadService } from './services/ModelDownloadService'
import { ModelFileService, resolveModelsDirectory } from './services/ModelFileService'
import { V2OverlayController } from './services/overlay/V2OverlayController'
import { StartupFailureReporter } from './services/StartupFailureReporter'

// IPC Handlers
import { DataIpcHandlers as HistoryIpcHandlers } from './features/history/HistoryIpcHandlers'
import { AvailableTranscriptionModelsIpcHandlers } from './features/transcription/AvailableTranscriptionModelsIpcHandlers'
import { SettingsIpcHandlers } from './features/settings/SettingsIpcHandlers'
import { SettingsShortcutIpcHandlers } from './features/settings/SettingsShortcutIpcHandlers'
import { SettingsOpenAiCredentialIpcHandlers } from './features/settings/SettingsOpenAiCredentialIpcHandlers'
import { SettingsOpenAiCredentialService } from './features/settings/SettingsOpenAiCredentialService'
import { AiProviderIpcHandlers } from './features/settings/AiProviderIpcHandlers'
import { ModelManagementIpcHandlers } from './features/transcription/ModelManagementIpcHandlers'
import { ModelInstallJobService } from './features/transcription/ModelInstallJobService'
import { SettingsModelIpcHandlers } from './features/transcription/SettingsModelIpcHandlers'
import { SettingsModelService } from './features/transcription/SettingsModelService'
import {
  captureProductionRecordingStart,
  OnboardingTryCoordinator
} from './features/transcription/OnboardingTryCoordinator'
import { TranscriptionSessionService } from './features/transcription/TranscriptionSessionService'
import { TranscriptionSessionIpcHandlers } from './features/transcription/TranscriptionSessionIpcHandlers'
import { TranscriptionProviderManager } from './features/transcription/TranscriptionProviderManager'
import { CaptureService } from './features/transcription/capture/CaptureService'
import { shouldUseMainCapture } from './features/transcription/capture/CaptureLaunchPolicy'
import { ElectronMicrophonePermissionPort } from './features/transcription/capture/ElectronMicrophonePermissionPort'
import { NativeMicrophoneCapturePort } from './features/transcription/capture/NativeMicrophoneCapturePort'
import { IpcChannels, SettingsKeys } from '../common/ipcEvents'
import { DEFAULT_ONBOARDING_SEMANTIC_STATE } from '../common/types/onboarding'
import { resolveE2eFixtureLaunchConfig } from './testing/E2eFixtureLaunchConfig'
import {
  createE2eFixturePermissionPort,
  E2eFixtureMicrophonePort
} from './testing/E2eFixtureMicrophonePort'
import { FixtureTranscriptionService } from './testing/FixtureTranscriptionService'
import { E2eArtifactSink, NOOP_SESSION_ARTIFACT_SINK } from './testing/E2eArtifactSink'
import { E2eScenarioDriver } from './testing/E2eScenarioDriver'
import { E2eKeychainPort } from './testing/E2eKeychainPort'
import {
  createFixtureExternalInsertAdapter,
  createProductionExternalInsertAdapter
} from './features/transcription/ElectronExternalInsertAdapter'
import type { ExternalInsertAdapter } from './features/transcription/ExternalInsertAdapter'
import { InsertNudgeIpcHandlers } from './features/transcription/InsertNudgeIpcHandlers'
import { NativeInsertTargetPort } from './features/transcription/NativeInsertTargetPort'
import { TargetedExternalInsertAdapter } from './features/transcription/TargetedExternalInsertAdapter'
import { ReadinessService } from './features/readiness/ReadinessService'
import {
  ElectronPermissionReadinessPort,
  electronPermissionAppLifecycle
} from './features/readiness/ElectronPermissionReadinessPort'
import { ReadinessIpcHandlers } from './features/readiness/ReadinessIpcHandlers'
import {
  MicrophoneDeviceIpcHandlers,
  type DefaultMicrophoneNamePort
} from './features/readiness/MicrophoneDeviceIpcHandlers'
import { SetupFixtureDiagnostic } from './features/readiness/SetupFixtureDiagnostic'
import { PermissionService } from './features/readiness/PermissionService'
import { OnboardingService } from './features/readiness/OnboardingService'
import { OnboardingIpcHandlers } from './features/readiness/OnboardingIpcHandlers'
import {
  isPackagedSmokeSettingsRoute,
  recordPackagedSmokeReadiness,
  recordPackagedSmokeStage,
  resolvePackagedSmokeLaunchConfig
} from './testing/PackagedSmokeLaunchConfig'
import {
  isNormalDevelopmentLaunch,
  resolveDevelopmentLaunchSurface,
  resolveUserDataDirectoryName
} from './DevelopmentLaunchPolicy'

// Launch configs are parsed before `whenReady` so the profile path is settled before any
// persistence service runs. Both resolvers are main-only, allowlisted, development-only, and
// require a separately supplied temporary profile.
const packagedSmokeLaunchConfig = resolvePackagedSmokeLaunchConfig({
  argv: process.argv,
  env: process.env,
  isPackaged: app.isPackaged
})
if (packagedSmokeLaunchConfig) {
  app.setPath('userData', packagedSmokeLaunchConfig.userDataDir)
  recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'profile-configured')
}

const e2eFixtureLaunchConfig = resolveE2eFixtureLaunchConfig({
  argv: process.argv,
  appRoot: app.getAppPath(),
  isPackaged: app.isPackaged
})
const normalDevelopmentLaunch = isNormalDevelopmentLaunch({
  electronViteRendererUrl: process.env.ELECTRON_RENDERER_URL,
  isPackaged: app.isPackaged,
  hasE2eFixtureLaunch: Boolean(e2eFixtureLaunchConfig),
  hasPackagedSmokeLaunch: Boolean(packagedSmokeLaunchConfig)
})
const resetOnboardingForTesting =
  !e2eFixtureLaunchConfig &&
  !packagedSmokeLaunchConfig &&
  process.argv.includes('--reset-onboarding-for-testing')

// Fixture and packaged-smoke launches retain their explicitly isolated profiles. Normal launches
// resolve the Saywave profile before Electron or any persistence service can use it.
if (!e2eFixtureLaunchConfig && !packagedSmokeLaunchConfig) {
  app.setPath(
    'userData',
    join(app.getPath('appData'), resolveUserDataDirectoryName(normalDevelopmentLaunch))
  )
}

// Profile resolution must precede Electron's lock: requesting the lock creates Singleton* files in
// the new userData directory and would make Electron's otherwise empty bootstrap shell look like a
// populated Saywave profile. Once userData is resolved, Electron owns ordinary single-instance
// enforcement.
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) app.quit()

// Keep the shipping baseline while allowing the required development-only A/B measurement.
if (process.env.SAYWAVE_HARDWARE_ACCELERATION !== '1') app.disableHardwareAcceleration()

let windowManager: WindowManager
let trayService: TrayService
let hotkeyService: HotkeyService
let transcriptionWorkflowService: TranscriptionWorkflowService
let settingsService: SettingsService
let historyService: HistoryService
let historyRepository: LocalHistoryRepository
let audioService: AudioService
let secureStorageService: SecureStorageService
let aiProviderManager: AiProviderManager
let appDetectorService: AppDetectorService
let overlayNativeHelperService: OverlayNativeHelperService
let overlayController: V2OverlayController
let transcriptionSessionService: TranscriptionSessionService
let captureService: CaptureService | undefined
let externalInsertAdapter: ExternalInsertAdapter
let targetedInsertAdapter: TargetedExternalInsertAdapter | undefined
let insertNudgeIpcHandlers: InsertNudgeIpcHandlers | undefined
let e2eArtifactSink: E2eArtifactSink | undefined

let historyIpcHandlers: HistoryIpcHandlers
let availableTranscriptionModelsIpcHandlers: AvailableTranscriptionModelsIpcHandlers
let transcriptionSessionIpcHandlers: TranscriptionSessionIpcHandlers
let settingsIpcHandlers: SettingsIpcHandlers
let settingsShortcutIpcHandlers: SettingsShortcutIpcHandlers
let settingsOpenAiCredentialIpcHandlers: SettingsOpenAiCredentialIpcHandlers
let aiProviderIpcHandlers: AiProviderIpcHandlers
let modelManagementIpcHandlers: ModelManagementIpcHandlers
let modelInstallJobService: ModelInstallJobService
let settingsModelService: SettingsModelService
let settingsModelIpcHandlers: SettingsModelIpcHandlers
let settingsOpenAiCredentialService: SettingsOpenAiCredentialService
let readinessService: ReadinessService
let readinessIpcHandlers: ReadinessIpcHandlers
let microphoneDeviceIpcHandlers: MicrophoneDeviceIpcHandlers
let permissionService: PermissionService
let onboardingService: OnboardingService
let onboardingIpcHandlers: OnboardingIpcHandlers
let onboardingTryCoordinator: OnboardingTryCoordinator
let disposeTrayHotkeyProbeListener: (() => void) | undefined
let pendingDevelopmentReveal = false

const showDevelopmentSurface = (): boolean => {
  if (!normalDevelopmentLaunch || !windowManager || !settingsService) return false
  app.dock?.show()
  const completed = settingsService.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE).completed
  const surface = resolveDevelopmentLaunchSurface(normalDevelopmentLaunch, completed)
  if (surface === 'onboarding') {
    const onboarding = windowManager.createOnboardingWindow()
    onboarding.show()
    onboarding.focus()
    return true
  }
  const fullApp = windowManager.createFullAppWindow('/')
  if (fullApp.isMinimized()) fullApp.restore()
  fullApp.show()
  fullApp.focus()
  return true
}

if (gotTheLock) {
  app.on('second-instance', () => {
    if (normalDevelopmentLaunch && !showDevelopmentSurface()) pendingDevelopmentReveal = true
  })
}

// App Ready Event
const initialization = app.whenReady().then(async () => {
  electronApp.setAppUserModelId('com.pjpentz.saywave')
  packagedSmokeLaunchConfig && recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'electron-ready')
  if (packagedSmokeLaunchConfig?.forceStartupFailure) {
    throw new Error('Packaged smoke forced a startup failure for native-dialog evidence')
  }

  // Electron alone owns profile-path resolution. Every model consumer receives this one service.
  const modelFileService = new ModelFileService({
    modelsDirectory: resolveModelsDirectory(
      e2eFixtureLaunchConfig ? e2eFixtureLaunchConfig.userDataDir : app.getPath('userData')
    )
  })
  packagedSmokeLaunchConfig &&
    recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'model-path-ready')
  const modelDownloadService = new ModelDownloadService({ modelFileService })
  // Reclaim partial downloads orphaned by a crash or force quit; the service preserves the
  // partials it can still resume, so this only removes bytes no install can use. Awaited so the
  // sweep can never overlap a download the user starts once windows exist.
  await modelDownloadService
    .cleanupTempFiles()
    .catch(() => console.error('[Main] Startup temporary model-file cleanup failed'))

  // Initialize Core Services
  windowManager = new WindowManager({
    e2eFixtureLaunch: Boolean(e2eFixtureLaunchConfig)
  })
  // Before any window loads: deny every browser permission a Saywave window does not need.
  installPermissionPolicy(session.defaultSession, windowManager)
  transcriptionSessionService = new TranscriptionSessionService()
  overlayNativeHelperService = new OverlayNativeHelperService()
  overlayController = new V2OverlayController(
    windowManager,
    transcriptionSessionService,
    overlayNativeHelperService
  )
  let defaultMicrophoneNamePort: DefaultMicrophoneNamePort = {
    getDefaultMicrophoneName: () => null
  }
  // One capture path: real launches run Apple's voice-processing unit, fixture launches replay
  // their verified WAV through the same service, and packaged smoke launches never touch a device.
  if (shouldUseMainCapture({ hasPackagedSmokeLaunch: Boolean(packagedSmokeLaunchConfig) })) {
    if (e2eFixtureLaunchConfig) {
      captureService = new CaptureService({
        microphone: new E2eFixtureMicrophonePort(e2eFixtureLaunchConfig),
        permission: createE2eFixturePermissionPort()
      })
    } else {
      const microphone = new NativeMicrophoneCapturePort()
      defaultMicrophoneNamePort = microphone
      captureService = new CaptureService({
        microphone,
        permission: new ElectronMicrophonePermissionPort()
      })
    }
  }
  secureStorageService = new SecureStorageService(
    e2eFixtureLaunchConfig || packagedSmokeLaunchConfig ? new E2eKeychainPort() : undefined
  )
  settingsService = new SettingsService(secureStorageService)
  await settingsService.init() // Ensure settings are loaded before hotkeys
  // SettingsService is the sole persistent settings owner. This still runs before any window is
  // created, so the native theme is ready for the initial renderer surface.
  const storedTheme = settingsService.getSetting(SettingsKeys.THEME)
  nativeTheme.themeSource = storedTheme
  console.log(`[Main] Initial theme source set to: ${storedTheme}`)
  // Fixture launches run on a temporary profile; silencing the overlay's cues there keeps the
  // unattended audio suite quiet without a test-only signal reaching the renderer.
  if (e2eFixtureLaunchConfig) settingsService.setSetting(SettingsKeys.PLAY_SOUNDS, false)
  if (resetOnboardingForTesting) {
    settingsService.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
      ...DEFAULT_ONBOARDING_SEMANTIC_STATE
    })
  }
  modelInstallJobService = new ModelInstallJobService({
    modelFileService,
    downloadService: modelDownloadService,
    selection: {
      getActiveModelId: () => settingsService.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL),
      setActiveModelId: (modelId) =>
        settingsService.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, modelId)
    }
  })
  const permissionPort = new ElectronPermissionReadinessPort()
  permissionService = new PermissionService({
    native: permissionPort,
    lifecycle: electronPermissionAppLifecycle
  })
  readinessService = new ReadinessService({
    settings: settingsService,
    models: modelFileService,
    permissions: permissionService
  })
  appDetectorService = new AppDetectorService()
  hotkeyService = new HotkeyService(
    windowManager,
    settingsService,
    appDetectorService,
    overlayController,
    transcriptionSessionService,
    electronGlobalShortcutPort
  )
  overlayController.setRecordingScopeHandlers(
    (sessionId) => {
      if (!hotkeyService.activateRecordingScopedHotkeys(sessionId)) {
        overlayController.requestCancel()
        return
      }
      onboardingTryCoordinator?.recordingStarted(sessionId)
      targetedInsertAdapter?.prepareForCapture()
    },
    (sessionId, outcome, errorCode) => {
      hotkeyService.deactivateRecordingScopedHotkeys()
      if (outcome === 'processing') {
        onboardingTryCoordinator?.transcribing(sessionId)
        return false
      }
      if (outcome === 'cancelled') {
        onboardingTryCoordinator?.cancelled(sessionId)
        return false
      }
      if (!onboardingTryCoordinator?.ownsSession(sessionId)) return false
      onboardingTryCoordinator.failed(sessionId, errorCode ?? 'TRANSCRIPTION_FAILED')
      return true
    }
  )
  overlayController.setMessageRetryHandler(() => void hotkeyService.requestStart('tray'))
  trayService = new TrayService(windowManager, hotkeyService, {
    semantics: {
      hasCompletedFirstDictation: () =>
        settingsService.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE).firstSuccessfulDictation,
      getStartDisplayLabel: () =>
        hotkeyService
          .getOnboardingHotkeyProbe()
          .bindings.find((binding) => binding.action === 'start')?.displayLabel ?? '⌥ Space'
    },
    showCompletionCue: async (request) => await windowManager.showMenuBarCompletionCue(request),
    copyLastTranscript: async () => {
      // An explicit menu action, so the main process may replace the clipboard contents.
      const latest = await historyService.getLatestHistoryItem()
      if (!latest?.text) return false
      clipboard.writeText(latest.text)
      return true
    }
  })
  disposeTrayHotkeyProbeListener = hotkeyService.onHotkeyProbeChanged(() =>
    trayService.refreshMenu()
  )
  onboardingService = new OnboardingService({
    settings: settingsService,
    models: modelInstallJobService,
    permissions: permissionService,
    hotkeys: hotkeyService
  })
  onboardingTryCoordinator = new OnboardingTryCoordinator({
    readiness: {
      getSnapshot: async () => await onboardingService.getSnapshot(),
      getSelectedModelJob: async () => {
        const probe = await modelInstallJobService.getProbe()
        return probe.jobs.find((job) => job.selected) ?? null
      }
    },
    window: {
      isFocusedAndEligible: () => {
        const onboarding = windowManager.getOnboardingWindow()
        return Boolean(
          onboarding &&
            !onboarding.isDestroyed() &&
            onboarding.isVisible() &&
            onboarding.isFocused()
        )
      }
    },
    session: {
      startProductionRecording: async () =>
        await captureProductionRecordingStart(
          async () =>
            await hotkeyService.requestStart('hotkey', {
              skipActiveAppDetection: true
            }),
          () => transcriptionSessionService.getCurrent()?.sessionId ?? null
        ),
      cancelProductionSession: (sessionId) => {
        if (transcriptionSessionService.getCurrent()?.sessionId === sessionId) {
          overlayController.requestCancel()
        }
      }
    },
    publisher: {
      publish: (event) => {
        const onboarding = windowManager.getOnboardingWindow()
        if (onboarding && !onboarding.isDestroyed()) {
          onboarding.webContents.send(IpcChannels.ONBOARDING_TRY_EVENT, event)
        }
      }
    }
  })
  hotkeyService.setStartInterceptor({
    isEligible: () => {
      const onboarding = windowManager.getOnboardingWindow()
      return Boolean(
        onboarding && !onboarding.isDestroyed() && onboarding.isVisible() && onboarding.isFocused()
      )
    },
    intercept: async () => {
      await onboardingTryCoordinator.startIfEligible()
      return true
    }
  })
  modelInstallJobService.on('changed', () => {
    void onboardingTryCoordinator.refreshWaitingForModel()
  })
  windowManager.setOnboardingCloseHandler(() => {
    void onboardingTryCoordinator.windowClosed()
  })

  // Initialize Feature Services & Providers
  historyRepository = new LocalHistoryRepository()
  historyService = new HistoryService(historyRepository)
  audioService = new AudioService()
  aiProviderManager = new AiProviderManager(settingsService, secureStorageService)
  settingsModelService = new SettingsModelService({
    jobs: modelInstallJobService,
    modelFileService,
    revealItemInFolder: (path) => shell.showItemInFolder(path),
    selection: {
      getSelection: () => settingsService.getActiveTranscriptionModelSelection(),
      setSelectedModelId: (modelId) =>
        settingsService.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, modelId),
      compareAndSetSelection: (expected, modelId) =>
        settingsService.compareAndSetActiveTranscriptionModel(expected, modelId),
      getOpenAiKeyStatus: () => settingsService.getApiKeyStatus('openai')
    }
  })
  settingsOpenAiCredentialService = new SettingsOpenAiCredentialService(
    aiProviderManager,
    settingsService,
    () => settingsModelService.reconcileUnavailableSelection()
  )
  if (e2eFixtureLaunchConfig) {
    e2eArtifactSink = new E2eArtifactSink(e2eFixtureLaunchConfig)
    const fixtureTranscriptionService = new FixtureTranscriptionService(e2eFixtureLaunchConfig)
    transcriptionWorkflowService = fixtureTranscriptionService
    externalInsertAdapter = createFixtureExternalInsertAdapter(
      fixtureTranscriptionService.getExpectedResult() ?? ''
    )
  } else {
    const transcriptionProviderManager = new TranscriptionProviderManager(
      settingsService,
      secureStorageService,
      { modelFileService }
    )
    transcriptionWorkflowService = new TranscriptionService(
      settingsService,
      aiProviderManager,
      secureStorageService,
      transcriptionProviderManager
    )
    // Stop & Insert follows the app the person stopped in: it pastes in place, writes in the
    // background, or waits for them to return. Fixture launches keep the deterministic adapter.
    targetedInsertAdapter = new TargetedExternalInsertAdapter(
      createProductionExternalInsertAdapter(),
      new NativeInsertTargetPort(),
      {
        show: (state) => windowManager.showInsertNudge(state),
        hide: () => windowManager.hideInsertNudge()
      },
      { writeText: (text) => clipboard.writeText(text) }
    )
    externalInsertAdapter = targetedInsertAdapter
    const targetedInsert = targetedInsertAdapter
    overlayController.setStopInsertHandler((sessionId) => targetedInsert.captureTarget(sessionId))
    insertNudgeIpcHandlers = new InsertNudgeIpcHandlers(windowManager, targetedInsert)
  }
  packagedSmokeLaunchConfig && recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'services-ready')
  // Initialize IPC Handlers
  historyIpcHandlers = new HistoryIpcHandlers(historyService, windowManager)
  availableTranscriptionModelsIpcHandlers = new AvailableTranscriptionModelsIpcHandlers(
    transcriptionWorkflowService,
    windowManager
  )
  transcriptionSessionIpcHandlers = new TranscriptionSessionIpcHandlers(
    windowManager,
    audioService,
    transcriptionWorkflowService,
    historyService,
    transcriptionSessionService,
    overlayController,
    externalInsertAdapter,
    e2eArtifactSink ?? NOOP_SESSION_ARTIFACT_SINK,
    {
      completed: () => {
        if (onboardingService.markFirstSuccessfulDictation()) trayService.refreshMenu()
      },
      failed: () => undefined
    },
    onboardingTryCoordinator
  )
  if (captureService) {
    const mainCapture = captureService
    const sessionHandlers = transcriptionSessionIpcHandlers
    overlayController.setMainCapture({
      capture: mainCapture,
      readiness: {
        hasAvailableSelectedTranscriptionModel: () =>
          transcriptionWorkflowService.hasAvailableSelectedModel().catch(() => false),
        getReadiness: () => readinessService.getSnapshot('review')
      },
      audioSink: {
        submit: (sessionId, wav) => sessionHandlers.submitSessionAudio(sessionId, wav)
      }
    })
  }
  settingsIpcHandlers = new SettingsIpcHandlers(settingsService, windowManager)
  settingsShortcutIpcHandlers = new SettingsShortcutIpcHandlers(hotkeyService, windowManager)
  settingsModelIpcHandlers = new SettingsModelIpcHandlers(settingsModelService, windowManager)
  settingsOpenAiCredentialIpcHandlers = new SettingsOpenAiCredentialIpcHandlers(
    settingsOpenAiCredentialService,
    windowManager,
    () => onboardingService.refreshLiveState()
  )
  aiProviderIpcHandlers = new AiProviderIpcHandlers(aiProviderManager, windowManager)
  modelManagementIpcHandlers = new ModelManagementIpcHandlers(ipcMain, windowManager, {
    downloadService: modelDownloadService,
    installJobService: modelInstallJobService,
    emitOnboardingJob: (snapshot) => {
      const onboarding = windowManager.getOnboardingWindow()
      if (onboarding && !onboarding.isDestroyed()) {
        onboarding.webContents.send(IpcChannels.ONBOARDING_MODEL_JOB_CHANGED, snapshot)
      }
    }
  })
  readinessIpcHandlers = new ReadinessIpcHandlers(
    readinessService,
    windowManager,
    e2eFixtureLaunchConfig
      ? new SetupFixtureDiagnostic(
          join(app.getAppPath(), 'tests', 'fixtures', 'audio'),
          audioService
        )
      : undefined
  )
  microphoneDeviceIpcHandlers = new MicrophoneDeviceIpcHandlers(
    defaultMicrophoneNamePort,
    windowManager
  )
  onboardingIpcHandlers = new OnboardingIpcHandlers(
    onboardingService,
    permissionService,
    hotkeyService,
    windowManager,
    onboardingTryCoordinator,
    {
      openSettings: () => {
        windowManager.createFullAppWindow('/settings').show()
      },
      copyText: (text) => clipboard.writeText(text)
    },
    async () => await trayService.showCompletionCueOnce()
  )

  // Register IPC Handlers
  historyIpcHandlers.register()
  availableTranscriptionModelsIpcHandlers.register()
  settingsIpcHandlers.register()
  settingsShortcutIpcHandlers.register()
  settingsModelIpcHandlers.register()
  settingsOpenAiCredentialIpcHandlers.register()
  aiProviderIpcHandlers.register()
  modelManagementIpcHandlers.register()
  readinessIpcHandlers.register()
  microphoneDeviceIpcHandlers.register()
  onboardingIpcHandlers.register()
  insertNudgeIpcHandlers?.register()

  // The dictation overlay is pre-created only after every feature IPC handler is registered.
  overlayController.prepare()
  // Build the capture unit now so the first dictation pays a device start, not a device build.
  captureService?.warmUp()

  // Register App Services
  trayService.init() // Assuming init() method exists
  packagedSmokeLaunchConfig && recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'tray-ready')

  if (!e2eFixtureLaunchConfig && !packagedSmokeLaunchConfig) {
    const completed = settingsService.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE).completed
    const surface = resolveDevelopmentLaunchSurface(normalDevelopmentLaunch, completed)
    if (surface === 'onboarding') windowManager.createOnboardingWindow()
    if (normalDevelopmentLaunch && (surface === 'full-app' || pendingDevelopmentReveal)) {
      showDevelopmentSurface()
      pendingDevelopmentReveal = false
    } else if (normalDevelopmentLaunch) {
      app.dock?.show()
    }
  }

  if (packagedSmokeLaunchConfig) {
    const settingsRouteLoaded = await new Promise<boolean>((resolve) => {
      let settled = false
      let timeout: NodeJS.Timeout | undefined
      const settle = (loaded: boolean): void => {
        if (settled) return
        settled = true
        if (timeout) clearTimeout(timeout)
        resolve(loaded)
      }
      windowManager.createFullAppWindow('/settings', (settingsWindow) => {
        const isAlreadyLoadedSettingsRoute = (): boolean =>
          !settingsWindow.webContents.isLoading() &&
          isPackagedSmokeSettingsRoute(settingsWindow.webContents.getURL())
        if (isAlreadyLoadedSettingsRoute()) {
          settle(true)
          return
        }
        timeout = setTimeout(() => settle(false), 5000)
        settingsWindow.webContents.once('did-finish-load', () => {
          settle(isPackagedSmokeSettingsRoute(settingsWindow.webContents.getURL()))
        })
        settingsWindow.webContents.once('did-fail-load', () => settle(false))
      })
    })
    recordPackagedSmokeReadiness(packagedSmokeLaunchConfig, {
      mainInitialized: true,
      trayIconNonEmpty: trayService.hasNonEmptyIcon(),
      modelsDirectory: modelFileService.getModelsDirectory(),
      settingsRouteLoaded
    })
    recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'settings-route-loaded')
  }

  // Default open/close behavior
  app.on('activate', function () {
    if (normalDevelopmentLaunch) showDevelopmentSurface()
  })

  // Set up application menu (optional, can be basic)
  const menu = Menu.buildFromTemplate([
    {
      label: app.getName(),
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    }
  ])
  Menu.setApplicationMenu(menu)

  ipcMain.handle(IpcChannels.GET_ALL_INSTALLED_APPS, async (event) => {
    windowManager.assertTrustedRenderer(event)
    return await appDetectorService.getAllInstalledApps()
  })

  console.log('Application initialized successfully.')
  console.log('[Main] Dictation overlay initialized')
  e2eArtifactSink?.record({ phase: 'main-ready' })
  if (e2eFixtureLaunchConfig && e2eArtifactSink) {
    new E2eScenarioDriver(e2eFixtureLaunchConfig, {
      hotkeyService,
      overlayController,
      sessionService: transcriptionSessionService,
      artifactSink: e2eArtifactSink,
      openHistory: () => windowManager.createFullAppWindow('/').show(),
      exit: (code) => app.exit(code),
      sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
    }).start()
  }
  if (packagedSmokeLaunchConfig)
    recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'startup-ready')
})
initialization.catch(() => {
  if (packagedSmokeLaunchConfig) {
    try {
      recordPackagedSmokeStage(packagedSmokeLaunchConfig, 'initialization-failed')
    } catch {
      // Evidence collection must not interfere with the user-facing failure path.
    }
  }
  new StartupFailureReporter({
    showErrorBox: (title, message) => dialog.showErrorBox(title, message),
    exit: (code) => app.exit(code)
  }).report()
})

// Quit when all windows are closed (except on macOS)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// App Will Quit Event (Cleanup)
app.on('will-quit', () => {
  // Dispose IPC Handlers
  historyIpcHandlers?.dispose()
  availableTranscriptionModelsIpcHandlers?.dispose()
  settingsIpcHandlers?.dispose()
  settingsShortcutIpcHandlers?.dispose()
  settingsModelIpcHandlers?.dispose()
  settingsOpenAiCredentialIpcHandlers?.dispose()
  aiProviderIpcHandlers?.dispose()
  settingsModelService?.dispose()
  modelManagementIpcHandlers?.dispose()
  readinessIpcHandlers?.dispose()
  microphoneDeviceIpcHandlers?.dispose()
  onboardingIpcHandlers?.dispose()
  insertNudgeIpcHandlers?.dispose()
  targetedInsertAdapter?.dispose()

  // Unregister global shortcuts
  disposeTrayHotkeyProbeListener?.()
  disposeTrayHotkeyProbeListener = undefined
  hotkeyService?.dispose() // Use dispose() to clean up hotkeys
  onboardingService?.dispose()
  permissionService?.dispose()
  overlayController?.dispose()
  captureService?.dispose()
  trayService?.dispose()
  windowManager?.dispose()
})
