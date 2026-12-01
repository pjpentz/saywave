import type {
  ModelInstallErrorCode,
  ModelInstallJobSnapshot,
  OnboardingLiveProbeSnapshot,
  OnboardingProviderChoice,
  OnboardingScreen,
  OnboardingTryMode,
  OnboardingTryPipelinePhase,
  OnboardingWhisperModelId
} from '../../../common/types/onboarding'

import type { ShortcutAction } from '@common/types/shortcuts'

export type OnboardingCopyState = 'idle' | 'copied' | 'unavailable'
export type OnboardingTryPhase = OnboardingTryUiPhase | OnboardingTryPipelinePhase

export type OnboardingBranch = Exclude<OnboardingProviderChoice, 'unset'>
export type InteriorScreen = Exclude<OnboardingScreen, 'intro'>
export type OnboardingTryUiPhase =
  | 'arming'
  | 'waiting-for-model'
  | 'armed'
  | 'starting'
  | 'listening'
  | 'transcribing'
  | 'finalizing'
  | 'typing'
  | 'success'
  | 'error'
export type OnboardingKeyboardAction = 'none' | 'back' | 'primary' | 'cancel-try'

export const MODEL_PRESENTATION: ReadonlyArray<{
  id: OnboardingWhisperModelId
  name: string
  size: string
  speed: 1 | 2 | 3
  accuracy: 1 | 2 | 3
}> = [
  { id: 'base.en', name: 'Base', size: '150 MB', speed: 3, accuracy: 1 },
  { id: 'small.en', name: 'Small', size: '500 MB', speed: 2, accuracy: 2 },
  { id: 'medium.en', name: 'Medium', size: '1.5 GB', speed: 1, accuracy: 3 }
]

export const entryScreenForSnapshot = (snapshot: OnboardingLiveProbeSnapshot): OnboardingScreen =>
  snapshot.entry.disposition === 'closed' ? 'intro' : snapshot.entry.screen

export const branchForSnapshot = (
  snapshot: OnboardingLiveProbeSnapshot
): OnboardingBranch | null => {
  if (snapshot.semantic.providerChoice === 'unset') return null
  return snapshot.semantic.providerChoice
}

export const nextScreen = (
  screen: OnboardingScreen,
  branch: OnboardingBranch
): OnboardingScreen => {
  switch (screen) {
    case 'intro':
      return 'speech-to-text'
    case 'speech-to-text':
      return branch === 'openai' ? 'connect-openai' : 'choose-model'
    case 'connect-openai':
    case 'choose-model':
      return 'microphone'
    case 'microphone':
      return 'text-insertion'
    case 'text-insertion':
      return 'try'
    case 'try':
      return 'try'
  }
}

export const previousScreen = (
  screen: OnboardingScreen,
  branch: OnboardingBranch
): OnboardingScreen => {
  switch (screen) {
    case 'intro':
      return 'intro'
    case 'speech-to-text':
      return 'intro'
    case 'connect-openai':
    case 'choose-model':
      return 'speech-to-text'
    case 'microphone':
      return branch === 'openai' ? 'connect-openai' : 'choose-model'
    case 'text-insertion':
      return 'microphone'
    case 'try':
      return 'text-insertion'
  }
}

export const modelJobFor = (
  jobs: readonly ModelInstallJobSnapshot[],
  modelId: OnboardingWhisperModelId
): ModelInstallJobSnapshot | undefined => jobs.find((job) => job.modelId === modelId)

export const installedModelCount = (jobs: readonly ModelInstallJobSnapshot[]): number =>
  jobs.filter((job) => job.phase === 'installed').length

export const defaultTryMode = (snapshot: OnboardingLiveProbeSnapshot): OnboardingTryMode =>
  snapshot.permissions.accessibility !== 'ready' ? 'review' : 'insert'

export interface ContinueGateInput {
  screen: OnboardingScreen
  branch: OnboardingBranch
  snapshot: OnboardingLiveProbeSnapshot
  apiKeyAccepted: boolean
  microphoneLive: boolean
}

export const canContinue = ({
  screen,
  branch,
  snapshot,
  apiKeyAccepted,
  microphoneLive
}: ContinueGateInput): boolean => {
  switch (screen) {
    case 'connect-openai':
      return branch === 'openai' && (apiKeyAccepted || snapshot.transcription.mayAdvance)
    case 'choose-model':
      return branch === 'local' && snapshot.transcription.mayAdvance
    case 'microphone':
      return microphoneLive || snapshot.permissions.microphone === 'granted'
    case 'text-insertion':
      return snapshot.permissions.accessibility === 'ready'
    default:
      return true
  }
}

export const formatModelProgress = (job: ModelInstallJobSnapshot): string => {
  if (job.phase === 'installed') return 'Installed'
  if (job.phase === 'verifying') return 'Verifying…'
  if (job.phase === 'installing') return 'Installing…'
  if (job.phase === 'queued') return 'Queued…'
  if (job.phase === 'interrupted') return 'Interrupted'
  return `${Math.max(0, Math.min(100, Math.round(job.percentage)))}%`
}

/**
 * Explains why a model install failed, in the same tone as Settings' phase label (see
 * `phaseLabel` in OfflineModels.tsx): a short, lowercase reason appended to a fixed lead-in. Kept
 * here so onboarding and Settings do not drift into two different vocabularies for the same
 * `ModelInstallErrorCode` union.
 */
export const formatModelFailure = (errorCode?: ModelInstallErrorCode): string =>
  errorCode
    ? `Could not install: ${errorCode.replaceAll('_', ' ').toLowerCase()}`
    : 'Could not install'

export const resolveOnboardingKeyboardAction = ({
  key,
  screen,
  tryPhase,
  capturingHotkey
}: {
  key: string
  screen: OnboardingScreen
  tryPhase: OnboardingTryUiPhase
  capturingHotkey: boolean
}): OnboardingKeyboardAction => {
  if (capturingHotkey) return 'none'
  if (key === 'Enter') return 'primary'
  if (key !== 'Escape') return 'none'
  if (screen !== 'try') return 'back'
  if (tryPhase === 'starting' || tryPhase === 'listening') return 'cancel-try'
  if (tryPhase === 'transcribing' || tryPhase === 'finalizing' || tryPhase === 'typing')
    return 'none'
  return 'back'
}

export const shortcutDisplayLabel = (
  snapshot: OnboardingLiveProbeSnapshot,
  action: ShortcutAction
): string =>
  snapshot.hotkeys.bindings.find((binding) => binding.action === action)?.displayLabel ?? 'shortcut'

export const mergeModelJob = (
  snapshot: OnboardingLiveProbeSnapshot,
  job: ModelInstallJobSnapshot
): OnboardingLiveProbeSnapshot => {
  const jobs = snapshot.models.jobs
    .filter((candidate) => candidate.modelId !== job.modelId)
    .map((candidate) => (job.selected ? { ...candidate, selected: false } : candidate))
  return {
    ...snapshot,
    models: {
      ...snapshot.models,
      jobs: [...jobs, job],
      installedCount: [...jobs, job].filter((candidate) => candidate.phase === 'installed').length,
      activeModelId: job.selected ? job.modelId : snapshot.models.activeModelId
    },
    transcription:
      snapshot.semantic.providerChoice === 'local' && job.selected
        ? {
            choice: 'local',
            state:
              job.phase === 'installed'
                ? 'local-model-ready'
                : ['queued', 'downloading', 'verifying', 'installing'].includes(job.phase)
                  ? 'local-model-installing'
                  : job.phase === 'failed' || job.phase === 'interrupted'
                    ? 'local-model-failed'
                    : 'local-model-missing',
            selectedModelId: job.modelId,
            mayAdvance: job.phase === 'installed',
            usableNow: job.phase === 'installed'
          }
        : snapshot.transcription
  }
}
