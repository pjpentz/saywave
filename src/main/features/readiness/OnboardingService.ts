import { EventEmitter } from 'node:events'

import { OPENAI_TRANSCRIPTION_MODEL } from '../../../common/constants'
import { SettingsKeys, type ProviderKeyStatus } from '../../../common/ipcEvents'
import {
  resolveOnboardingEntry,
  type CompleteOnboardingResult,
  type ModelInstallJobSnapshot,
  type OnboardingLiveProbeSnapshot,
  type OnboardingProviderChoice,
  type OnboardingSemanticState,
  type TranscriptionSetupProbe
} from '../../../common/types/onboarding'
import type { Settings } from '../settings/Settings'
import type { ModelInstallJobService } from '../transcription/ModelInstallJobService'
import type { HotkeyService } from '../../services/HotkeyService'
import type { PermissionService } from './PermissionService'

export interface OnboardingSettingsPort {
  getSetting<K extends keyof Settings>(key: K): Settings[K]
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void
  getApiKeyStatus(providerType: 'openai'): ProviderKeyStatus
}

export interface OnboardingServiceOptions {
  settings: OnboardingSettingsPort
  models: ModelInstallJobService
  permissions: PermissionService
  hotkeys: HotkeyService
}

/** Composes semantic intent with live, sanitized service probes. */
export class OnboardingService extends EventEmitter {
  private readonly unsubscribePermission: () => void
  private readonly unsubscribeHotkey: () => void
  private readonly handleModelChanged = (): void => this.scheduleChanged()
  private changePending = false
  private disposed = false

  public constructor(private readonly options: OnboardingServiceOptions) {
    super()
    this.unsubscribePermission = options.permissions.onProbeChanged(() => this.scheduleChanged())
    this.unsubscribeHotkey = options.hotkeys.onHotkeyProbeChanged(() => this.scheduleChanged())
    options.models.on('changed', this.handleModelChanged)
  }

  public async getSnapshot(): Promise<OnboardingLiveProbeSnapshot> {
    const semantic = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    const models = await this.options.models.getProbe()
    const credential = this.getCredentialProbe(semantic)
    const transcription = this.getTranscriptionProbe(semantic, credential, models.jobs)
    const permissions = this.options.permissions.refresh()
    const hotkeys = this.options.hotkeys.getOnboardingHotkeyProbe()
    return {
      semantic,
      credential,
      transcription,
      models,
      permissions,
      hotkeys,
      entry: resolveOnboardingEntry({ semantic, transcription, permissions, hotkeys })
    }
  }

  public async chooseProvider(
    choice: Exclude<OnboardingProviderChoice, 'unset'>
  ): Promise<OnboardingLiveProbeSnapshot> {
    const current = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    this.options.settings.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
      ...current,
      providerChoice: choice
    })
    if (choice === 'openai') {
      this.options.settings.setSetting(
        SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL,
        OPENAI_TRANSCRIPTION_MODEL
      )
    }
    const snapshot = await this.getSnapshot()
    this.emit('changed', snapshot)
    return snapshot
  }

  public async complete(): Promise<CompleteOnboardingResult> {
    const current = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    try {
      this.options.settings.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
        ...current,
        completed: true
      })
      return { status: 'success', showMenuBarHint: !current.menuBarHintShown }
    } catch {
      return {
        status: 'error',
        code: 'PERSISTENCE_FAILED',
        message: 'Onboarding could not be completed. Try again.'
      }
    }
  }

  /** Re-publishes probes after a main-owned Settings credential mutation. */
  public refreshLiveState(): void {
    this.scheduleChanged()
  }

  public markFirstSuccessfulDictation(): boolean {
    const current = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    if (current.firstSuccessfulDictation) return false
    this.options.settings.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
      ...current,
      firstSuccessfulDictation: true
    })
    this.scheduleChanged()
    return true
  }

  public shouldShowReviewInsertOffer(): boolean {
    const semantic = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    return (
      semantic.firstSuccessfulDictation &&
      !semantic.reviewInsertOfferShown &&
      this.options.permissions.refresh().accessibility !== 'ready'
    )
  }

  public dismissReviewInsertOffer(): void {
    const current = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    if (current.reviewInsertOfferShown) return
    this.options.settings.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
      ...current,
      reviewInsertOfferShown: true
    })
  }

  public markMenuBarHintShown(): void {
    const current = this.options.settings.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE)
    if (current.menuBarHintShown) return
    this.options.settings.setSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE, {
      ...current,
      menuBarHintShown: true
    })
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribePermission()
    this.unsubscribeHotkey()
    this.options.models.off('changed', this.handleModelChanged)
    this.removeAllListeners()
  }

  private scheduleChanged(): void {
    if (this.changePending || this.disposed) return
    this.changePending = true
    queueMicrotask(() => {
      this.changePending = false
      if (this.disposed) return
      void this.getSnapshot().then((snapshot) => this.emit('changed', snapshot))
    })
  }

  private getCredentialProbe(
    semantic: OnboardingSemanticState
  ): OnboardingLiveProbeSnapshot['credential'] {
    if (semantic.providerChoice !== 'openai') return 'unchecked'
    const status = this.options.settings.getApiKeyStatus('openai')
    if (status === 'configured') return 'configured'
    if (status === 'not-configured') return 'missing'
    return 'unavailable'
  }

  private getTranscriptionProbe(
    semantic: OnboardingSemanticState,
    credential: OnboardingLiveProbeSnapshot['credential'],
    jobs: readonly ModelInstallJobSnapshot[]
  ): TranscriptionSetupProbe {
    if (semantic.providerChoice === 'unset') {
      return {
        choice: 'unset',
        state: 'unselected',
        selectedModelId: null,
        mayAdvance: false,
        usableNow: false
      }
    }
    if (semantic.providerChoice === 'openai') {
      const ready = credential === 'configured'
      return {
        choice: 'openai',
        state:
          credential === 'unavailable'
            ? 'openai-key-unavailable'
            : ready
              ? 'openai-key-ready'
              : 'openai-key-missing',
        selectedModelId: null,
        mayAdvance: ready,
        usableNow: ready
      }
    }

    const selected = jobs.find((job) => job.selected)
    if (!selected) {
      return {
        choice: 'local',
        state: 'local-model-missing',
        selectedModelId: null,
        mayAdvance: false,
        usableNow: false
      }
    }
    const active = ['queued', 'downloading', 'verifying', 'installing'].includes(selected.phase)
    const installed = selected.phase === 'installed'
    const failed = selected.phase === 'failed' || selected.phase === 'interrupted'
    return {
      choice: 'local',
      state: installed
        ? 'local-model-ready'
        : active
          ? 'local-model-installing'
          : failed
            ? 'local-model-failed'
            : 'local-model-missing',
      selectedModelId: selected.modelId,
      mayAdvance: installed,
      usableNow: installed
    }
  }
}
