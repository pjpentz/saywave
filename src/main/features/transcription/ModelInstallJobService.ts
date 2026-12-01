import { EventEmitter } from 'node:events'
import { totalmem } from 'node:os'

import {
  ONBOARDING_WHISPER_MODEL_IDS,
  type ModelInstallErrorCode,
  type ModelInstallJobSnapshot,
  type ModelInstallPhase,
  type OnboardingModelProbe,
  type OnboardingWhisperModelId,
  type StartModelInstallResult
} from '../../../common/types/onboarding'
import {
  ModelDownloadError,
  type DownloadProgress,
  type ModelDownloadInfo,
  type ModelDownloadService
} from '../../services/ModelDownloadService'
import type { ModelFileService } from '../../services/ModelFileService'

export interface ActiveTranscriptionModelPort {
  getActiveModelId(): string
  setActiveModelId(modelId: OnboardingWhisperModelId): void | Promise<void>
}

export interface ModelInstallSystemPort {
  totalMemoryBytes(): number
}

export interface ModelInstallJobServiceOptions {
  modelFileService: ModelFileService
  downloadService: ModelDownloadService
  selection: ActiveTranscriptionModelPort
  system?: ModelInstallSystemPort
}

const RAM_REQUIREMENTS_BYTES: Record<OnboardingWhisperModelId, number> = {
  'base.en': 8 * 1024 ** 3,
  'small.en': 8 * 1024 ** 3,
  'medium.en': 16 * 1024 ** 3
}

const defaultSystem: ModelInstallSystemPort = { totalMemoryBytes: () => totalmem() }

/** Phases in which a job still owns work that a new start must not duplicate. */
const ACTIVE_JOB_PHASES: readonly ModelInstallPhase[] = [
  'queued',
  'downloading',
  'verifying',
  'installing'
]

const isActivePhase = (phase: ModelInstallPhase): boolean => ACTIVE_JOB_PHASES.includes(phase)

/** Main-owned install jobs remain alive when the onboarding renderer navigates or closes. */
export class ModelInstallJobService extends EventEmitter {
  private readonly jobs = new Map<OnboardingWhisperModelId, ModelInstallJobSnapshot>()
  /**
   * Sticky cancel requests. `downloadService.cancelDownload` only reaches a transfer that is still
   * in flight, so a cancel arriving while a job verifies or installs would otherwise be dropped and
   * the install would complete against the user's explicit request.
   */
  private readonly cancelRequested = new Set<OnboardingWhisperModelId>()
  private readonly system: ModelInstallSystemPort
  private initialization: Promise<void> | null = null
  private setupSelectedModelId: OnboardingWhisperModelId | null = null
  private disposed = false

  private readonly handleProgress = (progress: DownloadProgress): void => {
    if (!this.isOnboardingModel(progress.modelName)) return
    const current = this.jobs.get(progress.modelName)
    if (!current || current.phase !== 'downloading') return
    this.update(progress.modelName, {
      downloadedBytes: progress.downloaded,
      totalBytes: progress.total,
      percentage: progress.percentage
    })
  }

  public constructor(private readonly options: ModelInstallJobServiceOptions) {
    super()
    this.system = options.system ?? defaultSystem
    for (const modelId of ONBOARDING_WHISPER_MODEL_IDS) {
      const info = this.requireModelInfo(modelId)
      this.jobs.set(modelId, this.emptyJob(modelId, info.expectedSize))
    }
    options.downloadService.on('progress', this.handleProgress)
  }

  public async initialize(): Promise<void> {
    if (!this.initialization) this.initialization = this.loadDurableState()
    await this.initialization
  }

  public async getProbe(): Promise<OnboardingModelProbe> {
    await this.initialize()
    const jobs = ONBOARDING_WHISPER_MODEL_IDS.map((modelId) => this.snapshot(modelId))
    return {
      jobs,
      installedCount: jobs.filter((job) => job.phase === 'installed').length,
      activeModelId: this.getActiveOnboardingModel()
    }
  }

  public async start(modelId: OnboardingWhisperModelId): Promise<StartModelInstallResult> {
    await this.initialize()
    const current = this.jobs.get(modelId)!
    if (isActivePhase(current.phase)) {
      return {
        status: 'error',
        code: 'ALREADY_ACTIVE',
        message: 'That model installation is already running.'
      }
    }
    if (current.phase === 'installed') {
      return {
        status: 'error',
        code: 'ALREADY_INSTALLED',
        message: 'That model is already installed.'
      }
    }

    const installedModel = (await this.options.modelFileService.getInstalledModels()).find(
      (candidate) => candidate.id === modelId
    )
    if (installedModel?.isValid) {
      try {
        await this.options.selection.setActiveModelId(modelId)
        const info = this.requireModelInfo(modelId)
        this.cancelRequested.delete(modelId)
        this.jobs.set(modelId, {
          modelId,
          phase: 'installed',
          downloadedBytes: info.expectedSize,
          totalBytes: info.expectedSize,
          percentage: 100,
          selected: false,
          retryable: false
        })
        this.setupSelectedModelId = null
        this.refreshSelection()
        const recovered = this.snapshot(modelId)
        this.emit('changed', recovered)
        return { status: 'accepted', job: recovered }
      } catch {
        return {
          status: 'error',
          code: 'INSTALL_FAILED',
          message: 'The installed model could not be selected.'
        }
      }
    }

    const info = this.requireModelInfo(modelId)
    if (this.system.totalMemoryBytes() < RAM_REQUIREMENTS_BYTES[modelId]) {
      return {
        status: 'error',
        code: 'SYSTEM_INCOMPATIBLE',
        message: 'This Mac does not have enough memory for that model.'
      }
    }
    const availableBytes = await this.options.modelFileService.getAvailableSpace()
    const reclaimableInvalidBytes =
      installedModel && !installedModel.isValid ? installedModel.fileSize : 0
    // A `null` reading means free space is unknown. Skip the pre-flight rather than refuse a start
    // that would have succeeded; a genuine disk-full failure is reported during the download.
    if (
      availableBytes !== null &&
      availableBytes + reclaimableInvalidBytes < info.expectedSize * 1.2
    ) {
      return {
        status: 'error',
        code: 'INSUFFICIENT_SPACE',
        message: 'There is not enough disk space to install that model.'
      }
    }

    if (installedModel && !(await this.options.downloadService.uninstallModel(modelId))) {
      return {
        status: 'error',
        code: 'INSTALL_FAILED',
        message: 'The invalid model could not be replaced.'
      }
    }

    this.setupSelectedModelId = modelId
    this.cancelRequested.delete(modelId)
    this.update(modelId, {
      phase: 'queued',
      downloadedBytes: current.phase === 'interrupted' ? current.downloadedBytes : 0,
      percentage: current.phase === 'interrupted' ? current.percentage : 0,
      selected: true,
      retryable: false,
      errorCode: undefined
    })
    this.refreshSelection()
    const accepted = this.snapshot(modelId)
    queueMicrotask(() => void this.run(modelId))
    return { status: 'accepted', job: accepted }
  }

  /**
   * Records a cancel for any job that has not yet committed an install. Aborting the transfer alone
   * is not enough: `cancelDownload` is a no-op once the download has resolved, so the sticky flag
   * is what lets `run` abandon the job at the next phase boundary.
   */
  public async cancel(modelId: OnboardingWhisperModelId): Promise<boolean> {
    await this.initialize()
    const cancellable = isActivePhase(this.jobs.get(modelId)!.phase)
    if (cancellable) this.cancelRequested.add(modelId)
    const abortedTransfer = await this.options.downloadService.cancelDownload(modelId)
    return cancellable || abortedTransfer
  }

  /**
   * Makes an already verified local model active without beginning a new job. Settings uses this
   * rather than writing the persisted selection directly, so onboarding and Settings retain one
   * main-owned local-model selection boundary.
   */
  public async selectInstalledModel(modelId: OnboardingWhisperModelId): Promise<boolean> {
    await this.initialize()
    const current = this.jobs.get(modelId)!
    if (current.phase !== 'installed') return false

    await this.options.selection.setActiveModelId(modelId)
    this.setupSelectedModelId = null
    this.refreshSelection()
    return true
  }

  /** Refreshes onboarding job selection after a compatible legacy local model is selected. */
  public async refreshActiveSelection(): Promise<void> {
    await this.initialize()
    this.setupSelectedModelId = null
    this.refreshSelection()
  }

  /**
   * Removes a completed onboarding model through the same download service that owns temporary
   * artifacts. Callers choose any follow-up selection only after this durable removal succeeds.
   */
  public async uninstall(modelId: OnboardingWhisperModelId): Promise<boolean> {
    await this.initialize()
    const current = this.jobs.get(modelId)!
    if (isActivePhase(current.phase)) return false
    if (!(await this.options.modelFileService.modelExists(modelId))) return false

    const removed = await this.options.downloadService.uninstallModel(modelId)
    if (!removed) return false

    this.resetJob(modelId)
    return true
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.options.downloadService.off('progress', this.handleProgress)
    this.removeAllListeners()
  }

  private async loadDurableState(): Promise<void> {
    const installed = await this.options.modelFileService.getInstalledModels()
    for (const modelId of ONBOARDING_WHISPER_MODEL_IDS) {
      const installedModel = installed.find((candidate) => candidate.id === modelId)
      const info = this.requireModelInfo(modelId)
      if (installedModel?.isValid) {
        this.jobs.set(modelId, {
          modelId,
          phase: 'installed',
          downloadedBytes: info.expectedSize,
          totalBytes: info.expectedSize,
          percentage: 100,
          selected: false,
          retryable: false
        })
        continue
      }
      if (installedModel && !installedModel.isValid) {
        this.jobs.set(modelId, {
          ...this.emptyJob(modelId, info.expectedSize),
          phase: 'failed',
          errorCode: 'CHECKSUM_MISMATCH',
          retryable: true
        })
        continue
      }
    }
    this.refreshSelection(false)
  }

  private async run(modelId: OnboardingWhisperModelId): Promise<void> {
    if (this.disposed) return
    if (await this.abandonIfCancelled(modelId)) return
    this.update(modelId, { phase: 'downloading' })
    try {
      const temporaryPath = await this.options.downloadService.downloadModel(modelId)
      if (this.disposed) return
      // The last boundary at which a cancel can still be honoured: the verified artifact is only a
      // temporary file until `installModel` links it into place.
      if (await this.abandonIfCancelled(modelId, true)) return
      this.update(modelId, { phase: 'verifying', percentage: 100 })
      this.update(modelId, { phase: 'installing' })
      await this.options.downloadService.installModel(temporaryPath, modelId)
      if (this.disposed) return
      // A cancel that lands while the install itself is in flight is honoured up to the activation
      // boundary: the freshly linked artifact is removed again so the cancelled model never becomes
      // the active selection. Only if that removal fails does the install stand as committed.
      if (
        this.cancelRequested.has(modelId) &&
        (await this.options.modelFileService.deleteModelFile(modelId))
      ) {
        this.resetJob(modelId)
        return
      }
      const totalBytes = this.requireModelInfo(modelId).expectedSize
      // The installed artifact is the commit point. Until the atomic install has completed,
      // keep production transcription on its previous selection.
      await this.options.selection.setActiveModelId(modelId)
      if (this.disposed) return
      this.update(modelId, {
        phase: 'installed',
        downloadedBytes: totalBytes,
        totalBytes,
        percentage: 100,
        retryable: false,
        errorCode: undefined
      })
      this.cancelRequested.delete(modelId)
      if (this.setupSelectedModelId === modelId) this.setupSelectedModelId = null
      this.refreshSelection()
    } catch (error) {
      if (this.disposed) return
      const failure = this.classifyFailure(error)
      if (failure === null) {
        this.resetJob(modelId)
        return
      }
      this.cancelRequested.delete(modelId)
      this.update(modelId, {
        phase: 'failed',
        retryable: true,
        errorCode: failure
      })
    }
  }

  /**
   * Returns true when a pending cancel has been honoured. Any temporary artifact the job still owns
   * is discarded first so nothing is left for a later run to treat as resumable.
   */
  private async abandonIfCancelled(
    modelId: OnboardingWhisperModelId,
    ownsTemporaryArtifact = false
  ): Promise<boolean> {
    if (!this.cancelRequested.has(modelId)) return false
    if (ownsTemporaryArtifact) await this.options.downloadService.discardDownloadArtifacts(modelId)
    this.resetJob(modelId)
    return true
  }

  /** Returns a job to its untouched not-installed state and clears any pending cancel. */
  private resetJob(modelId: OnboardingWhisperModelId): void {
    this.cancelRequested.delete(modelId)
    this.jobs.set(modelId, this.emptyJob(modelId, this.requireModelInfo(modelId).expectedSize))
    if (this.setupSelectedModelId === modelId) this.setupSelectedModelId = null
    this.refreshSelection()
    this.emit('changed', this.snapshot(modelId))
  }

  private classifyFailure(error: unknown): ModelInstallErrorCode | null {
    if (!(error instanceof ModelDownloadError)) return 'INSTALL_FAILED'
    switch (error.code) {
      case 'CANCELLED':
        return null
      case 'TIMEOUT':
        return 'TIMEOUT'
      case 'NO_NETWORK':
        return 'NO_NETWORK'
      case 'INSUFFICIENT_SPACE':
        return 'INSUFFICIENT_SPACE'
      case 'CHECKSUM_MISMATCH':
      case 'UNEXPECTED_SIZE':
      case 'REDIRECT_REJECTED':
        return 'CHECKSUM_MISMATCH'
      default:
        return 'INSTALL_FAILED'
    }
  }

  private refreshSelection(emit = true): void {
    const selected = this.setupSelectedModelId ?? this.getActiveOnboardingModel()
    for (const modelId of ONBOARDING_WHISPER_MODEL_IDS) {
      const job = this.jobs.get(modelId)!
      const nextSelected = modelId === selected
      if (job.selected === nextSelected) continue
      this.jobs.set(modelId, { ...job, selected: nextSelected })
      if (emit) this.emit('changed', this.snapshot(modelId))
    }
  }

  private getActiveOnboardingModel(): OnboardingWhisperModelId | null {
    const selected = this.options.selection.getActiveModelId()
    return this.isOnboardingModel(selected) ? selected : null
  }

  private update(
    modelId: OnboardingWhisperModelId,
    patch: Partial<Omit<ModelInstallJobSnapshot, 'modelId'>>
  ): void {
    const current = this.jobs.get(modelId)!
    const next = { ...current, ...patch, modelId }
    // A progress update normally has no opinion about an existing failure. Callers that begin a
    // retry or finish successfully pass `errorCode: undefined` deliberately to clear it.
    if (Object.hasOwn(patch, 'errorCode') && patch.errorCode === undefined) delete next.errorCode
    this.jobs.set(modelId, next)
    this.emit('changed', this.snapshot(modelId))
  }

  private snapshot(modelId: OnboardingWhisperModelId): ModelInstallJobSnapshot {
    return { ...this.jobs.get(modelId)! }
  }

  private emptyJob(modelId: OnboardingWhisperModelId, totalBytes: number): ModelInstallJobSnapshot {
    return {
      modelId,
      phase: 'not-installed',
      downloadedBytes: 0,
      totalBytes,
      percentage: 0,
      selected: false,
      retryable: false
    }
  }

  private requireModelInfo(modelId: OnboardingWhisperModelId): ModelDownloadInfo {
    const info = this.options.downloadService.getModelInfo(modelId)
    if (!info) throw new Error(`Missing onboarding model catalog entry: ${modelId}`)
    return info
  }

  private isOnboardingModel(value: string): value is OnboardingWhisperModelId {
    return (ONBOARDING_WHISPER_MODEL_IDS as readonly string[]).includes(value)
  }
}
