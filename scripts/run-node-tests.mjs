import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const groups = {
  unit: [
    'tests/appDetectorService.test.mts',
    'tests/audioService.test.mts',
    'tests/audioSessionFiles.test.mts',
    'tests/captureService.test.mts',
    'tests/pcmSpectrumAnalyser.test.mts',
    'tests/e2eKeychainPort.test.mts',
    'tests/e2eScenarioDriver.test.mts',
    'tests/externalInsertAdapter.test.mts',
    'tests/targetedExternalInsertAdapter.test.mts',
    'tests/backgroundInsertPolicy.test.mts',
    'tests/insertNudgePlacement.test.mts',
    'tests/historyService.test.mts',
    'tests/historyAutosaveQueue.test.mts',
    'tests/historyRendererContracts.test.mts',
    'tests/modelFileService.test.mts',
    'tests/modelInstallJobService.test.mts',
    'tests/microphoneMeterSession.test.mts',
    'tests/onboardingContract.test.mts',
    'tests/developmentLaunchPolicy.test.mts',
    'tests/onboardingService.test.mts',
    'tests/onboardingPersistence.test.mts',
    'tests/onboardingProductionTryIntegration.test.mts',
    'tests/onboardingTryCoordinator.test.mts',
    'tests/onboardingWizard.test.mts',
    'tests/onboardingShortcutPresentation.test.mts',
    'tests/localWhisperProvider.test.mts',
    'tests/historyRepository.test.mts',
    'tests/keychainStatusIsolation.test.mts',
    'tests/openAiCredentialCopy.test.mts',
    'tests/openAiClientConfiguration.test.mts',
    'tests/permissionPolicy.test.mts',
    'tests/openAiKeyValidation.test.mts',
    'tests/hotkeyService.test.mts',
    'tests/mainCaptureSession.test.mts',
    'tests/nativeMicrophoneCapturePort.test.mts',
    'tests/shortcutCapture.test.mts',
    'tests/soundCueScheduler.test.mts',
    'tests/permissionService.test.mts',
    'tests/promptCatalog.test.mts',
    'tests/overlayGeometry.test.mts',
    'tests/overlayPlacement.test.mts',
    'tests/overlayCursorPollLifecycle.test.mts',
    'tests/overlayPayloads.test.mts',
    'tests/overlayUiState.test.mts',
    'tests/visualizerAppearanceContracts.test.mts',
    'tests/partialTranscriptRecovery.test.mts',
    'tests/recordingLimitWatcher.test.mts',
    'tests/recordingLimits.test.mts',
    'tests/recordingTimer.test.mts',
    'tests/readinessService.test.mts',
    'tests/realWhisperAcceptance.test.mts',
    'tests/resolveTranscriptionDestination.test.mts',
    'tests/reviewEditor.test.mts',
    'tests/secureStorageService.test.mts',
    'tests/safeLogger.test.mts',
    'tests/settingsService.test.mts',
    'tests/testRegistry.test.mts',
    'tests/settingsModelService.test.mts',
    'tests/settingsRefreshContracts.test.mts',
    'tests/startTiming.test.mts',
    'tests/startupFailureReporter.test.mts',
    'tests/transcriptCleaner.test.mts',
    'tests/transcriptionProviderManager.test.mts',
    'tests/transcriptionService.test.mts',
    'tests/transcriptionSessionService.test.mts',
    'tests/transformAvailability.test.mts'
  ],
  integration: [
    'tests/e2eArtifactSink.test.mts',
    'tests/e2eFixtureMicrophonePort.test.mts',
    'tests/e2eFixtureLaunchConfig.test.mts',
    'tests/packagedSmokeLaunchConfig.test.mts',
    'tests/fixtureTranscriptionService.test.mts',
    'tests/modelDownloadService.test.mts'
  ],
  packaging: ['tests/packagingBaseline.test.mts'],
  security: [
    'tests/securityBaseline.test.mts',
    'tests/rendererSecurity.test.mts',
    'tests/rendererPayloadValidation.test.mts'
  ]
}

const group = process.argv[2]
if (!group || !(group in groups)) {
  console.error(`Expected one test group: ${Object.keys(groups).join(', ')}`)
  process.exitCode = 1
} else {
  const profileRoot = mkdtempSync(join(tmpdir(), 'saywave-test-profile-'))
  const profileDir = join(profileRoot, 'profile')
  const tempDir = join(profileRoot, 'tmp')
  mkdirSync(profileDir, { recursive: true })
  mkdirSync(tempDir, { recursive: true })
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
        '--experimental-transform-types',
        '--experimental-loader',
        './scripts/ts-extension-loader.mjs',
        '--test',
        ...groups[group]
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          TZ: 'UTC',
          SAYWAVE_TEST_PROFILE_DIR: profileDir,
          SAYWAVE_TEST_TEMP_DIR: tempDir
        }
      }
    )
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(profileRoot, { recursive: true, force: true })
  }
}
