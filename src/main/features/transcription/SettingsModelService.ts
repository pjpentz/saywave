import { EventEmitter } from 'node:events'

import { OPENAI_TRANSCRIPTION_MODEL } from '../../../common/constants'
import type { ProviderKeyStatus } from '../../../common/ipcEvents'
import {
  isSettingsWhisperModelId,
  SETTINGS_WHISPER_MODEL_IDS,
  type SettingsModelOperationErrorCode,
  type SettingsModelOperationResult,
  type SettingsModelRevealResult,
  type SettingsModelSnapshot,
  type SettingsWhisperModelId
} from '../../../common/types/settingsModels'
import type { ModelFileService } from '../../services/ModelFileService'
import type { ModelInstallJobService } from './ModelInstallJobService'

export interface SettingsTranscriptionSelectionPort {
  getSelection(): SettingsTranscriptionSelection
  setSelectedModelId(modelId: string): void | Promise<void>
  compareAndSetSelection(
    expected: SettingsTranscriptionSelection,
    modelId: string
  ): SettingsTranscriptionSelection | null | Promise<SettingsTranscriptionSelection | null>
  getOpenAiKeyStatus(): ProviderKeyStatus
}

export interface SettingsTranscriptionSelection {
  modelId: string
  revision: number
}

export interface SettingsModelServiceOptions {
  jobs: ModelInstallJobService
  modelFileService: ModelFileService
  selection: SettingsTranscriptionSelectionPort
  /** Injected OS file-browser reveal (Electron `shell.showItemInFolder` in composition). */
  revealItemInFolder: (path: string) => void
}

const LOCAL_FALLBACK_ORDER: readonly SettingsWhisperModelId[] = ['base.en', 'small.en', 'medium.en']

/**
 * Settings-facing projection over the durable, main-owned Whisper install jobs. It intentionally
 * contains no window or renderer lifetime: closing Settings merely stops listening to snapshots.
 */
export class SettingsModelService extends EventEmitter {
  private readonly uninstallStates = new Map<
    SettingsWhisperModelId,
    'idle' | 'uninstalling' | 'failed'
  >()
  private mutationTail: Promise<void> = Promise.resolve()
  private disposed = false

  private readonly handleJobChanged = (): void => {
    if (!this.disposed) void this.publishReconciledSnapshot()
  }

  public constructor(private readonly options: SettingsModelServiceOptions) {
    super()
    for (const modelId of SETTINGS_WHISPER_MODEL_IDS) this.uninstallStates.set(modelId, 'idle')
    options.jobs.on('changed', this.handleJobChanged)
  }

  public async getSnapshot(): Promise<SettingsModelSnapshot> {
    const [probe, installedModels] = await Promise.all([
      this.options.jobs.getProbe(),
      this.options.modelFileService.getInstalledModels()
    ])
    const selectedModelId = this.options.selection.getSelection().modelId
    const installedById = new Map(
      installedModels
        .filter((model) => isSettingsWhisperModelId(model.id))
        .map((model) => [model.id as SettingsWhisperModelId, model])
    )
    const jobById = new Map(probe.jobs.map((job) => [job.modelId, job]))
    const rows = SETTINGS_WHISPER_MODEL_IDS.map((modelId) => {
      const installed = installedById.get(modelId)
      const valid = installed?.isValid ?? false
      return {
        modelId,
        installed: installed !== undefined,
        valid,
        // `active` is the model dictation would actually use, not the persisted preference. When
        // the selected model is removed and nothing local can replace it the id stays as a standing
        // preference, so a row keyed on the raw selection read `In use` beside its own `Install`
        // button until another model was chosen. Main resolves that here rather than asking each
        // renderer to re-derive it.
        active: selectedModelId === modelId && installed !== undefined && valid,
        job: jobById.get(modelId) ?? null,
        uninstallState: this.uninstallStates.get(modelId) ?? 'idle'
      }
    })
    const selectedRow = rows.find((row) => row.modelId === selectedModelId)

    const openAiKeyStatus = this.options.selection.getOpenAiKeyStatus()
    return {
      rows,
      selectedModelId,
      activeLocalModelId: selectedRow?.active ? selectedRow.modelId : null,
      cloud: {
        modelId: OPENAI_TRANSCRIPTION_MODEL,
        keyStatus: openAiKeyStatus,
        available: openAiKeyStatus === 'configured'
      }
    }
  }

  /**
   * Reveals an installed model file in the OS file browser. The path is derived here from the
   * validated model id — the renderer never supplies a filesystem path across IPC.
   */
  public async reveal(modelId: SettingsWhisperModelId): Promise<SettingsModelRevealResult> {
    const installed = (await this.options.modelFileService.getInstalledModels()).find(
      (model) => model.id === modelId
    )
    if (!installed?.isValid) {
      return {
        status: 'error',
        code: 'NOT_INSTALLED',
        message: 'That model is not installed.'
      }
    }
    try {
      this.options.revealItemInFolder(installed.filePath)
      return { status: 'success' }
    } catch {
      console.error('[SettingsModelService] Model reveal failed')
      return {
        status: 'error',
        code: 'NOT_INSTALLED',
        message: 'The model file could not be shown.'
      }
    }
  }

  public async start(modelId: SettingsWhisperModelId): Promise<SettingsModelOperationResult> {
    return await this.enqueueMutation(() => this.startInstall(modelId))
  }

  public async retry(modelId: SettingsWhisperModelId): Promise<SettingsModelOperationResult> {
    return await this.enqueueMutation(() => this.startInstall(modelId))
  }

  private async startInstall(
    modelId: SettingsWhisperModelId
  ): Promise<SettingsModelOperationResult> {
    const result = await this.options.jobs.start(modelId)
    if (result.status === 'accepted')
      return { status: 'success', snapshot: await this.getSnapshot() }
    return await this.errorResult(result.code, result.message)
  }

  public async uninstall(modelId: SettingsWhisperModelId): Promise<SettingsModelOperationResult> {
    return await this.enqueueMutation(() => this.uninstallModel(modelId))
  }

  private async uninstallModel(
    modelId: SettingsWhisperModelId
  ): Promise<SettingsModelOperationResult> {
    if (!isSettingsWhisperModelId(modelId)) return await this.invalidModelResult()

    const before = await this.getSnapshot()
    const target = before.rows.find((row) => row.modelId === modelId)
    if (!target?.installed) {
      return await this.errorResult('MODEL_UNAVAILABLE', 'That local model is not installed.')
    }

    this.uninstallStates.set(modelId, 'uninstalling')
    await this.publishCurrentSnapshot()
    const selectionBeforeFallback = this.options.selection.getSelection()
    const fallback =
      selectionBeforeFallback.modelId === modelId ? await this.findAvailableFallback(modelId) : null
    let appliedFallback: SettingsTranscriptionSelection | null = null
    if (fallback) {
      try {
        // Only replace the model being removed. A selection or completed install that wins while
        // fallback discovery is in progress must remain authoritative.
        const applied = await this.compareAndSelectModel(selectionBeforeFallback, fallback)
        if (applied) {
          appliedFallback = applied
        } else if (this.options.selection.getSelection().modelId === modelId) {
          this.uninstallStates.set(modelId, 'idle')
          await this.publishCurrentSnapshot()
          return await this.errorResult(
            'UNINSTALL_FAILED',
            'The model selection changed, so the model was not removed. Try again.'
          )
        }
      } catch {
        this.uninstallStates.set(modelId, 'idle')
        await this.publishCurrentSnapshot()
        return await this.errorResult(
          'PERSISTENCE_FAILED',
          'The replacement selection could not be saved, so the model was not removed.'
        )
      }
    }
    let removed = false
    try {
      removed = await this.options.jobs.uninstall(modelId)
    } catch {
      removed = false
    }
    if (!removed) {
      this.uninstallStates.set(modelId, 'failed')
      if (appliedFallback) {
        try {
          // Do not undo a newer selection made after the fallback was applied.
          await this.compareAndSelectModel(appliedFallback, modelId)
        } catch {
          // The fallback is still a valid installed selection. Keep that consistent state when
          // restoring the original preference is unavailable.
        }
      }
      await this.publishCurrentSnapshot()
      return await this.errorResult('UNINSTALL_FAILED', 'That local model could not be removed.')
    }

    if (!(await this.reconcileRemovedSelection(modelId))) {
      this.uninstallStates.set(modelId, 'failed')
      await this.publishCurrentSnapshot()
      return await this.errorResult(
        'PERSISTENCE_FAILED',
        'The model was removed, but the replacement selection could not be saved.'
      )
    }

    this.uninstallStates.set(modelId, 'idle')
    await this.publishCurrentSnapshot()
    return { status: 'success', snapshot: await this.getSnapshot() }
  }

  /**
   * When the persisted choice is no longer usable, write the next available model so Settings can
   * list only usable options. Leaves the stale id when nothing remains so the empty state can render.
   */
  public async reconcileUnavailableSelection(): Promise<SettingsModelSnapshot> {
    return await this.enqueueMutation(async () => {
      await this.restoreUsableSelection()
      const snapshot = await this.getSnapshot()
      // Publish even when the id is unchanged so Settings drops a now-unusable cloud option
      // after the API key is removed.
      if (!this.disposed) this.emit('changed', snapshot)
      return snapshot
    })
  }

  public async select(modelId: string): Promise<SettingsModelOperationResult> {
    return await this.enqueueMutation(() => this.selectModel(modelId))
  }

  private async selectModel(modelId: string): Promise<SettingsModelOperationResult> {
    if (modelId === OPENAI_TRANSCRIPTION_MODEL) {
      try {
        await this.options.selection.setSelectedModelId(modelId)
        await this.options.jobs.refreshActiveSelection()
      } catch {
        return await this.errorResult(
          'PERSISTENCE_FAILED',
          'The transcription selection could not be saved.'
        )
      }
      await this.publishCurrentSnapshot()
      return { status: 'success', snapshot: await this.getSnapshot() }
    }
    if (!isSettingsWhisperModelId(modelId)) return await this.invalidModelResult()

    const snapshot = await this.getSnapshot()
    const target = snapshot.rows.find((row) => row.modelId === modelId)
    if (!target?.installed || !target.valid) {
      return await this.errorResult(
        'MODEL_UNAVAILABLE',
        'Install a valid local model before selecting it.'
      )
    }
    try {
      await this.selectLocalModel(modelId)
    } catch {
      return await this.errorResult(
        'PERSISTENCE_FAILED',
        'The transcription selection could not be saved.'
      )
    }
    await this.publishCurrentSnapshot()
    return { status: 'success', snapshot: await this.getSnapshot() }
  }

  public dispose(): void {
    this.disposed = true
    this.options.jobs.off('changed', this.handleJobChanged)
    this.removeAllListeners()
  }

  private async enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
    const predecessor = this.mutationTail
    let release!: () => void
    this.mutationTail = new Promise<void>((resolve) => {
      release = resolve
    })
    await predecessor
    try {
      return await operation()
    } finally {
      release()
    }
  }

  private async selectLocalModel(modelId: SettingsWhisperModelId): Promise<void> {
    const selected = await this.options.jobs.selectInstalledModel(modelId)
    if (!selected) throw new Error('Selected model is no longer installed')
  }

  private async compareAndSelectModel(
    expected: SettingsTranscriptionSelection,
    modelId: string
  ): Promise<SettingsTranscriptionSelection | null> {
    const selected = await this.options.selection.compareAndSetSelection(expected, modelId)
    if (!selected) return null
    try {
      await this.options.jobs.refreshActiveSelection()
    } catch (error) {
      try {
        await this.options.selection.compareAndSetSelection(selected, expected.modelId)
      } catch {
        // Preserve the original refresh failure. A newer selection still wins the rollback race.
      }
      throw error
    }
    return selected
  }

  private async reconcileRemovedSelection(modelId: SettingsWhisperModelId): Promise<boolean> {
    return await this.restoreUsableSelection(modelId)
  }

  /**
   * Replace an unusable persisted choice with the next installed local model. Cloud is never chosen
   * here: a later recording would otherwise upload without an explicit cloud selection.
   * `requiredCurrentModelId` keeps uninstall from clobbering a newer user selection.
   */
  private async restoreUsableSelection(requiredCurrentModelId?: string): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const current = this.options.selection.getSelection()
      if (requiredCurrentModelId && current.modelId !== requiredCurrentModelId) return true
      const snapshot = await this.getSnapshot()
      if (this.isUsableModel(snapshot, current.modelId)) return true
      const fallback = this.availableFallbackFrom(snapshot, current.modelId)
      if (!fallback) return true
      const selected = await this.options.selection.compareAndSetSelection(current, fallback)
      if (!selected) continue
      try {
        await this.options.jobs.refreshActiveSelection()
      } catch {
        // The persisted replacement is authoritative and must not roll back to an unavailable model.
      }
      return true
    }
    const latest = this.options.selection.getSelection()
    if (requiredCurrentModelId) return latest.modelId !== requiredCurrentModelId
    return this.isUsableModel(await this.getSnapshot(), latest.modelId)
  }

  private async findAvailableFallback(excludedModelId: string): Promise<string | null> {
    return this.availableFallbackFrom(await this.getSnapshot(), excludedModelId)
  }

  private availableFallbackFrom(
    snapshot: SettingsModelSnapshot,
    excludedModelId?: string
  ): string | null {
    const local =
      LOCAL_FALLBACK_ORDER.find((modelId) => {
        const row = snapshot.rows.find((candidate) => candidate.modelId === modelId)
        return modelId !== excludedModelId && row?.installed && row.valid
      }) ?? null
    if (local) return local
    return null
  }

  private isUsableModel(snapshot: SettingsModelSnapshot, modelId: string): boolean {
    if (modelId === OPENAI_TRANSCRIPTION_MODEL) return snapshot.cloud.available
    const row = snapshot.rows.find((candidate) => candidate.modelId === modelId)
    return Boolean(row?.installed && row.valid)
  }

  private async invalidModelResult(): Promise<SettingsModelOperationResult> {
    return await this.errorResult('INVALID_MODEL', 'That local model is not supported.')
  }

  private async errorResult(
    code: SettingsModelOperationErrorCode,
    message: string
  ): Promise<SettingsModelOperationResult> {
    return { status: 'error', code, message, snapshot: await this.getSnapshot() }
  }

  private async publishCurrentSnapshot(): Promise<void> {
    const snapshot = await this.getSnapshot()
    if (!this.disposed) this.emit('changed', snapshot)
  }

  /**
   * A completed install can make a local model usable while the persisted local choice still is
   * not, so a job-driven snapshot is healed before it reaches Settings. Selection stays main-owned:
   * the heal is serialized and refuses to run once the selection has moved on, whereas a renderer
   * persisting a replacement from a snapshot it had already outgrown could overwrite a newer
   * explicit choice. An explicitly chosen cloud model is never replaced here; a missing key must
   * stay visible as a blocked cloud selection rather than silently becoming local.
   */
  private async publishReconciledSnapshot(): Promise<void> {
    const snapshot = await this.getSnapshot()
    const selectedModelId = snapshot.selectedModelId
    if (
      selectedModelId !== OPENAI_TRANSCRIPTION_MODEL &&
      !this.isUsableModel(snapshot, selectedModelId) &&
      this.availableFallbackFrom(snapshot) !== null
    ) {
      await this.enqueueMutation(() => this.restoreUsableSelection(selectedModelId))
      await this.publishCurrentSnapshot()
      return
    }
    if (!this.disposed) this.emit('changed', snapshot)
  }
}
