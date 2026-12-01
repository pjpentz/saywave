import {
  type AccessibilityReadiness,
  type MicrophoneReadiness,
  type ReadinessAction,
  type ReadinessIntent,
  type ReadinessSnapshot,
  type RefinementReadiness,
  type TranscriptionReadiness
} from '../../../common/types/readiness'
import type { OnboardingPermissionProbe } from '../../../common/types/onboarding'
import {
  DEFAULT_OPENAI_REFINEMENT_MODEL,
  OPENAI_TRANSCRIPTION_MODEL
} from '../../../common/constants'
import { SettingsKeys, type ProviderKeyStatus } from '../../../common/ipcEvents'
import { PRODUCT_NAME } from '../../../common/product'
import type { InstalledModel } from '../../services/ModelFileService'
import type { Settings } from '../settings/Settings'

export interface ReadinessSettingsPort {
  getSetting<K extends keyof Settings>(key: K): Settings[K]
  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void
  getApiKeyStatus(providerType: 'openai'): ProviderKeyStatus
}

export interface ReadinessModelsPort {
  getInstalledModels(): Promise<InstalledModel[]>
}

/**
 * PermissionService owns native probes. Readiness only consumes its passive,
 * cached result so it cannot create a second permission subsystem.
 */
export interface PassivePermissionReadinessPort {
  getProbe(): OnboardingPermissionProbe
}

export interface ReadinessServiceOptions {
  settings: ReadinessSettingsPort
  models: ReadinessModelsPort
  permissions: PassivePermissionReadinessPort
}

interface Recommendation {
  action: ReadinessAction
  message: string
}

/**
 * Produces one non-secret, main-owned setup view. It intentionally obtains
 * credential state from persisted metadata only; do not add secret reads here.
 */
export class ReadinessService {
  public constructor(private readonly options: ReadinessServiceOptions) {}

  public async getSnapshot(intent: ReadinessIntent): Promise<ReadinessSnapshot> {
    const installedModels = await this.getInstalledModels()
    const transcription = this.getTranscriptionReadiness(installedModels)
    const refinement = this.getRefinementReadiness()
    const permissions = this.options.permissions.getProbe()
    const microphone = permissions.microphone
    // Review remains fully usable without Accessibility and does not expose its
    // state as a requirement. PermissionService's probe itself is passive.
    const accessibility = this.getAccessibilityReadiness(intent, permissions)
    const openAiKeyStatus = this.options.settings.getApiKeyStatus('openai')
    const recommendation = this.recommend({
      transcription,
      refinement,
      microphone,
      accessibility,
      openAiKeyStatus
    })

    return {
      // Persisted metadata is intentionally enough for connected/key-gate UI. Never replace this
      // with a Keychain probe on wizard paint, Settings, model discovery, or launch readiness.
      openAiKeyStatus,
      transcription,
      refinement,
      microphone,
      accessibility,
      intent,
      hotkeys: {
        start: this.options.settings.getSetting(SettingsKeys.HOTKEY_START),
        stopInsert: this.options.settings.getSetting(SettingsKeys.HOTKEY_STOP_INSERT),
        stopReview: this.options.settings.getSetting(SettingsKeys.HOTKEY_STOP_EDIT),
        cancel: this.options.settings.getSetting(SettingsKeys.HOTKEY_CANCEL)
      },
      recommendedAction: recommendation.action,
      recommendedMessage: recommendation.message
    }
  }

  private async getInstalledModels(): Promise<InstalledModel[]> {
    try {
      return await this.options.models.getInstalledModels()
    } catch {
      // Discovery is a best-effort, non-sensitive local operation. An empty
      // roster results in actionable missing-model guidance instead of raw IO details.
      return []
    }
  }

  private getTranscriptionReadiness(models: InstalledModel[]): TranscriptionReadiness {
    const selectedModel = this.options.settings.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL)
    if (selectedModel === OPENAI_TRANSCRIPTION_MODEL) {
      const status = this.options.settings.getApiKeyStatus('openai')
      if (status === 'configured') {
        return {
          provider: 'openai',
          modelId: selectedModel,
          usable: true,
          state: 'ready',
          message: 'OpenAI transcription is selected. Recorded audio is sent to OpenAI.'
        }
      }
      return {
        provider: 'openai',
        modelId: selectedModel,
        usable: false,
        state: status === 'unknown' ? 'credential-unknown' : 'credential-missing',
        message:
          status === 'unknown'
            ? 'OpenAI credential status has not been checked. Add or replace the API key to use cloud transcription.'
            : 'Add an OpenAI API key to use cloud transcription.'
      }
    }

    const model = models.find((candidate) => candidate.id === selectedModel)
    if (!model) {
      return {
        provider: 'local',
        modelId: selectedModel,
        usable: false,
        state: 'model-missing',
        message: 'Install the selected local Whisper model before recording locally.'
      }
    }
    if (!model.isValid) {
      return {
        provider: 'local',
        modelId: selectedModel,
        usable: false,
        state: 'model-invalid',
        message:
          'The selected local Whisper model is not valid. Reinstall that model before recording.'
      }
    }
    return {
      provider: 'local',
      modelId: selectedModel,
      usable: true,
      state: 'ready',
      message: 'Local Whisper transcription is ready and keeps recording audio on this Mac.'
    }
  }

  private getRefinementReadiness(): RefinementReadiness {
    // The established no-refinement selection must win over the legacy default
    // OpenAI provider, so a fresh profile never claims that cloud refinement is enabled.
    const activePromptId = this.options.settings.getSetting(
      SettingsKeys.ACTIVE_TRANSCRIPTION_PROMPT_ID
    )
    if (activePromptId === null) {
      return {
        provider: 'none',
        modelId: null,
        usable: true,
        experimental: false,
        state: 'ready',
        message: 'No transform is selected.'
      }
    }

    // The model is a per-transform setting, so readiness must report the active
    // prompt's own model; legacy prompts stored without one run with the default.
    const activePrompt = this.options.settings
      .getSetting(SettingsKeys.PROMPTS)
      .find((prompt) => prompt.id === activePromptId)
    const modelId = activePrompt?.model ?? DEFAULT_OPENAI_REFINEMENT_MODEL

    const status = this.options.settings.getApiKeyStatus('openai')
    if (status === 'configured') {
      return {
        provider: 'openai',
        modelId,
        usable: true,
        experimental: false,
        state: 'ready',
        message:
          'OpenAI transforms are selected. Transcript text is sent to OpenAI when a transform runs.'
      }
    }
    return {
      provider: 'openai',
      modelId,
      usable: false,
      experimental: false,
      state: status === 'unknown' ? 'credential-unknown' : 'credential-missing',
      message:
        status === 'unknown'
          ? 'OpenAI credential status has not been checked. Add or replace the API key to use transforms.'
          : 'Add an OpenAI API key to use transforms.'
    }
  }

  private getAccessibilityReadiness(
    intent: ReadinessIntent,
    permissions: OnboardingPermissionProbe
  ): AccessibilityReadiness {
    if (intent === 'review') return 'not-checked'
    return permissions.accessibility === 'ready' ? 'ready' : 'not-ready'
  }

  private recommend({
    transcription,
    refinement,
    microphone,
    accessibility,
    openAiKeyStatus
  }: {
    transcription: TranscriptionReadiness
    refinement: RefinementReadiness
    microphone: MicrophoneReadiness
    accessibility: AccessibilityReadiness
    openAiKeyStatus: ProviderKeyStatus
  }): Recommendation {
    if (!transcription.usable) {
      if (transcription.provider === 'local') {
        return {
          action: 'install-local-model',
          // Cloud is never selected automatically, so name it as the other way out whenever a key
          // is already saved. Uninstalling the last local model otherwise looks like a dead end.
          message:
            openAiKeyStatus === 'configured'
              ? 'Install a local Whisper model, or choose GPT Transcribe (cloud) in Settings, to continue.'
              : 'Install the selected local Whisper model to continue.'
        }
      }
      return {
        action:
          transcription.state === 'credential-unknown' ? 'replace-openai-key' : 'add-openai-key',
        message: 'Configure OpenAI credentials or choose a local Whisper model to continue.'
      }
    }
    if (!refinement.usable) {
      return {
        action: 'choose-refinement',
        message: 'Choose no transform or configure an OpenAI key before using transforms.'
      }
    }
    if (microphone !== 'granted') {
      return {
        action: 'allow-microphone',
        message: 'Run a recording test when you are ready to grant microphone access.'
      }
    }
    if (accessibility === 'not-ready') {
      return {
        action: 'enable-accessibility',
        message: `Enable Accessibility only if you want ${PRODUCT_NAME} to insert text into another app. Review works without it.`
      }
    }
    return { action: 'none', message: `${PRODUCT_NAME} is ready for the selected workflow.` }
  }
}
