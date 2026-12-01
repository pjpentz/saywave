import { constants, promises as fs } from 'fs'
import { join } from 'path'

/** Supported Whisper models. `tiny.en` was withdrawn, so leftover artifacts stay undiscovered. */
const WHISPER_MODEL_IDS = new Set(['base.en', 'small.en', 'medium.en'])

export interface ModelFileValidator {
  validate(filePath: string, type: 'whisper'): Promise<boolean>
}

export interface ModelFileServiceOptions {
  /** An app-owned, writable directory. Electron resolves userData in composition. */
  modelsDirectory: string
  validator?: ModelFileValidator
}

/** Resolves the sole writable model root from an already-resolved application profile. */
export function resolveModelsDirectory(userDataDirectory: string): string {
  return join(userDataDirectory, 'models')
}

export interface InstalledModel {
  id: string
  name: string
  filePath: string
  fileSize: number
  isValid: boolean
  type?: 'whisper'
}

export class ModelFileService {
  private readonly modelsDir: string
  private readonly validator?: ModelFileValidator

  constructor(options: ModelFileServiceOptions) {
    this.modelsDir = options.modelsDirectory
    this.validator = options.validator
  }

  async getInstalledModels(): Promise<InstalledModel[]> {
    try {
      await this.ensureModelsDirectory()
      const installedModels: InstalledModel[] = []
      const files = await fs.readdir(this.modelsDir)

      for (const file of files) {
        const modelName = this.getWhisperModelIdFromFile(file)
        if (!modelName) continue
        const filePath = join(this.modelsDir, file)
        const stats = await fs.lstat(filePath)
        if (!stats.isFile()) continue
        installedModels.push({
          id: modelName,
          name: this.getDisplayName(modelName),
          filePath,
          fileSize: stats.size,
          isValid: await this.validateModelFile(filePath),
          type: 'whisper'
        })
      }

      return installedModels
    } catch {
      console.error('[ModelFileService] Installed-model lookup failed')
      return []
    }
  }

  getModelFilePath(modelName: string): string {
    this.assertSupportedModelId(modelName)
    return join(this.modelsDir, `ggml-${modelName}.bin`)
  }

  async validateModelFile(filePath: string): Promise<boolean> {
    if (this.validator) return this.validator.validate(filePath, 'whisper')

    try {
      const stats = await fs.lstat(filePath)
      if (!stats.isFile() || stats.size < 10 * 1024 * 1024) return false
      await fs.access(filePath, constants.R_OK)
      return true
    } catch {
      console.error('[ModelFileService] Model validation failed')
      return false
    }
  }

  /**
   * Bytes available under the models root, or `null` when the platform cannot report it.
   *
   * A fabricated figure is worse than no figure: it either blocks a download that would have
   * succeeded or promises room that does not exist. Callers must skip their pre-flight check on
   * `null` and let a real write failure surface as an honest out-of-space error instead.
   */
  async getAvailableSpace(): Promise<number | null> {
    try {
      await this.ensureModelsDirectory()
      if (!fs.statfs) return null
      const stats = await fs.statfs(this.modelsDir)
      return stats.bavail * stats.bsize
    } catch {
      console.error('[ModelFileService] Available-space check failed')
      return null
    }
  }

  async ensureModelsDirectory(): Promise<void> {
    await fs.mkdir(this.modelsDir, { recursive: true })
  }

  async deleteModelFile(modelName: string): Promise<boolean> {
    try {
      await fs.unlink(this.getModelFilePath(modelName))
      console.log('[ModelFileService] Deleted model file')
      return true
    } catch {
      console.error('[ModelFileService] Model deletion failed')
      return false
    }
  }

  getModelsDirectory(): string {
    return this.modelsDir
  }

  async modelExists(modelName: string): Promise<boolean> {
    try {
      const filePath = this.getModelFilePath(modelName)
      const stats = await fs.lstat(filePath)
      if (!stats.isFile()) return false
      await fs.access(filePath, constants.R_OK)
      return true
    } catch {
      return false
    }
  }

  private getDisplayName(modelName: string): string {
    const displayNames: Record<string, string> = {
      'base.en': 'Base English (Local)',
      'small.en': 'Small English (Local)',
      'medium.en': 'Medium English (Local)'
    }
    return displayNames[modelName] || `${modelName} (Local)`
  }

  private assertSupportedModelId(modelName: string): void {
    if (!WHISPER_MODEL_IDS.has(modelName)) throw new Error(`Unsupported model ID: ${modelName}`)
  }

  private getWhisperModelIdFromFile(fileName: string): string | undefined {
    const modelId =
      fileName.startsWith('ggml-') && fileName.endsWith('.bin')
        ? fileName.slice('ggml-'.length, -'.bin'.length)
        : undefined
    return modelId && WHISPER_MODEL_IDS.has(modelId) ? modelId : undefined
  }
}
