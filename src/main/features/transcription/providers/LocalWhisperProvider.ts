import { spawn as spawnChildProcess, type ChildProcess } from 'child_process'
import { StringDecoder } from 'string_decoder'
import { constants, promises as fs } from 'fs'
import { arch, platform, totalmem } from 'os'
import { join } from 'path'
import { isHistoryText } from '../../../../common/rendererPayloadValidation'

import type {
  ITranscriptionProvider,
  ModelSpec,
  TranscriptionModel,
  TranscriptionOptions
} from './ITranscriptionProvider'
import { ModelFileService } from '../../../services/ModelFileService'
import { NoSpeechDetectedError } from './NoSpeechDetectedError'
import { PartialLocalTranscriptError } from './PartialLocalTranscriptError'

const MIN_TIMEOUT_MS = 5 * 60 * 1000
const MAX_TIMEOUT_MS = 20 * 60 * 1000
/** Allowance for loading the model before any audio is decoded. */
const MODEL_LOAD_ALLOWANCE_MS = 60 * 1000
/**
 * The slowest bundled model documents roughly 2.5x real time, i.e. 400ms of decode
 * per second of audio. Tripling that absorbs a loaded or thermally throttled Mac
 * while still bounding a wedged child process.
 */
const TIMEOUT_MS_PER_AUDIO_SECOND = 1200
const DEFAULT_TERMINATION_GRACE_MS = 2 * 1000
const MAX_CAPTURED_OUTPUT_BYTES = 1024 * 1024
/** AudioService always hands this provider 16 kHz mono PCM16 with a 44-byte header. */
const CONVERTED_AUDIO_BYTES_PER_SECOND = 16000 * 2
const WAV_HEADER_BYTES = 44

/**
 * Scales the deadline to the audio instead of a flat five minutes, which a long
 * recording on a slower model could exceed through no fault of its own.
 */
export const getLocalTranscriptionTimeoutMs = (audioDurationSeconds: number): number => {
  const scaled =
    MODEL_LOAD_ALLOWANCE_MS + Math.max(0, audioDurationSeconds) * TIMEOUT_MS_PER_AUDIO_SECOND
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(scaled)))
}

export interface WhisperProcessPort {
  readonly platform: string
  readonly arch: string
  readonly isPackaged: boolean
  readonly appPath: string
  readonly resourcesPath: string
  access(path: string, mode: number): Promise<void>
  /** Byte size of the converted audio, used only to scale the transcription deadline. */
  size(path: string): Promise<number>
  spawn(command: string, args: readonly string[]): ChildProcess
}

interface LocalWhisperProviderConfig {
  modelName?: string
  timeoutMs?: number
  terminationGraceMs?: number
  processPort?: WhisperProcessPort
  modelFileService: Pick<
    ModelFileService,
    'getModelFilePath' | 'getInstalledModels' | 'modelExists'
  >
}

const createProcessPort = (): WhisperProcessPort => ({
  platform: platform(),
  arch: arch(),
  // Avoid importing Electron at module load so the process boundary remains unit-testable.
  isPackaged: process.defaultApp !== true,
  appPath: process.cwd(),
  resourcesPath: process.resourcesPath,
  access: fs.access,
  size: async (path) => (await fs.stat(path)).size,
  spawn: (command, args) =>
    spawnChildProcess(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'] })
})

/**
 * Runs one prebuilt whisper.cpp command-line executable. The executable is deliberately
 * outside app.asar so a packaged application never compiles native code at startup.
 */
export class LocalWhisperProvider implements ITranscriptionProvider {
  readonly type = 'local' as const
  readonly name = 'Local Whisper'

  private readonly modelFileService: Pick<
    ModelFileService,
    'getModelFilePath' | 'getInstalledModels' | 'modelExists'
  >
  private readonly processPort: WhisperProcessPort
  /** Explicit override; when absent the deadline is derived from the audio length. */
  private readonly timeoutMs: number | undefined
  private readonly terminationGraceMs: number

  constructor(private readonly config: LocalWhisperProviderConfig) {
    this.modelFileService = config.modelFileService
    this.processPort = config.processPort ?? createProcessPort()
    this.timeoutMs = config.timeoutMs
    this.terminationGraceMs = config.terminationGraceMs ?? DEFAULT_TERMINATION_GRACE_MS
  }

  async transcribe(
    audioFilePath: string,
    modelName?: string,
    options: TranscriptionOptions = {}
  ): Promise<string> {
    if (options.signal?.aborted) throw new Error('Local transcription was cancelled.')

    const activeModelName = modelName || this.config.modelName || 'base.en'
    const modelPath = this.getModelFilePath(activeModelName)
    await this.assertReadable(modelPath, 'The selected local model is not available.')
    await this.assertReadable(audioFilePath, 'The recording file could not be accessed.')

    const binaryPath = await this.resolveWhisperBinary()
    const args = ['-m', modelPath, '-f', audioFilePath, '-l', 'en', '-nt']
    return this.runWhisper(
      binaryPath,
      args,
      await this.resolveTimeoutMs(audioFilePath),
      options.signal
    )
  }

  /**
   * The deadline this run will use. Exposed so the derivation from audio length is
   * observable: an explicit `timeoutMs` wins, otherwise the length of the converted
   * audio decides, and a size that cannot be read falls back to the minimum.
   */
  async resolveTimeoutMs(audioFilePath: string): Promise<number> {
    if (this.timeoutMs !== undefined) return this.timeoutMs
    return getLocalTranscriptionTimeoutMs(await this.readAudioSeconds(audioFilePath))
  }

  private async readAudioSeconds(audioFilePath: string): Promise<number> {
    try {
      const bytes = await this.processPort.size(audioFilePath)
      return Math.max(0, bytes - WAV_HEADER_BYTES) / CONVERTED_AUDIO_BYTES_PER_SECOND
    } catch {
      return 0
    }
  }

  /** Returns the explicit development or unpacked packaged runtime path. */
  async resolveWhisperBinary(): Promise<string> {
    if (this.processPort.platform !== 'darwin') {
      throw new Error('Local transcription is supported only on macOS Apple Silicon in this build.')
    }
    if (this.processPort.arch !== 'arm64') {
      throw new Error('The bundled local transcription runtime is incompatible with this Mac.')
    }

    const root = this.processPort.isPackaged
      ? this.processPort.resourcesPath
      : join(this.processPort.appPath, 'resources')
    const binaryPath = join(root, 'whisper', 'darwin-arm64', 'whisper-cli')
    try {
      await this.processPort.access(binaryPath, constants.X_OK)
    } catch {
      throw new Error('The local transcription runtime is missing or is not executable.')
    }
    return binaryPath
  }

  private async assertReadable(path: string, message: string): Promise<void> {
    try {
      await this.processPort.access(path, constants.R_OK)
    } catch {
      throw new Error(message)
    }
  }

  private runWhisper(
    binaryPath: string,
    args: readonly string[],
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      let settled = false
      let stdout = ''
      let stderrBytes = 0
      let terminationMessage: string | undefined
      // Structural, so the partial-transcript branch never depends on matching
      // user-visible copy.
      let terminationReason: 'timeout' | 'cancel' | undefined
      const timers: { timeout?: NodeJS.Timeout; forceKill?: NodeJS.Timeout } = {}

      const settle = (callback: () => void): void => {
        if (settled) return
        settled = true
        if (timers.timeout) clearTimeout(timers.timeout)
        if (timers.forceKill) clearTimeout(timers.forceKill)
        signal?.removeEventListener('abort', abort)
        callback()
      }

      let child: ChildProcess
      try {
        child = this.processPort.spawn(binaryPath, args)
      } catch {
        reject(new Error('Local transcription could not be started.'))
        return
      }

      const terminate = (message: string, reason: 'timeout' | 'cancel'): void => {
        if (settled || terminationMessage) return
        terminationMessage = message
        terminationReason = reason
        if (!child.kill('SIGTERM')) {
          settle(() => reject(new Error(message)))
          return
        }
        // A child that ignores SIGTERM must not keep consuming CPU or holding
        // the model/audio files after the session has visibly cancelled.
        timers.forceKill = setTimeout(() => {
          if (!settled) child.kill('SIGKILL')
        }, this.terminationGraceMs)
      }
      const abort = (): void => terminate('Local transcription was cancelled.', 'cancel')

      // Decoding across chunk boundaries matters now that a run can be cut off
      // mid-stream: a per-chunk toString would corrupt any character split across
      // the boundary and leave a partial transcript ending in a replacement char.
      const stdoutDecoder = new StringDecoder('utf8')
      child.stdout?.on('data', (chunk: Buffer | string) => {
        if (stdout.length >= MAX_CAPTURED_OUTPUT_BYTES) return
        const text = typeof chunk === 'string' ? chunk : stdoutDecoder.write(chunk)
        stdout += text.slice(0, MAX_CAPTURED_OUTPUT_BYTES - stdout.length)
      })
      // Stderr can aid process completion diagnostics but is intentionally not logged or surfaced.
      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderrBytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.byteLength
      })
      child.once('error', () => {
        const message = terminationMessage ?? 'Local transcription could not be started.'
        settle(() => reject(new Error(message)))
      })
      child.once('close', (code) => {
        if (terminationMessage) {
          // Settle only here, never at the timeout tick: settling early would clear
          // the SIGKILL escalation and leave a live child holding the model and the
          // audio file the session handler is about to delete.
          if (terminationReason === 'timeout') {
            const partial = parseWhisperTranscript(stdout)
            if (partial && isHistoryText(partial)) {
              settle(() => reject(new PartialLocalTranscriptError(partial)))
              return
            }
          }
          settle(() => reject(new Error(terminationMessage)))
          return
        }
        if (code !== 0) {
          settle(() => reject(new Error('Local transcription failed to complete.')))
          return
        }
        const transcript = parseWhisperTranscript(stdout)
        if (!transcript) {
          settle(() => reject(new NoSpeechDetectedError()))
          return
        }
        if (!isHistoryText(transcript)) {
          settle(() => reject(new Error('Local transcription produced an unsupported result.')))
          return
        }
        // Keep stderr consumed but intentionally do not expose it or transcript-bearing stdout.
        void stderrBytes
        settle(() => resolve(transcript))
      })

      timers.timeout = setTimeout(
        () => terminate('Local transcription timed out.', 'timeout'),
        timeoutMs
      )
      if (signal) {
        signal.addEventListener('abort', abort, { once: true })
        // Close the race between the early check in transcribe() and listener registration.
        if (signal.aborted) abort()
      }
    })
  }

  async getAvailableModels(): Promise<TranscriptionModel[]> {
    const availableModels: TranscriptionModel[] = []
    try {
      const installedModels = await this.modelFileService.getInstalledModels()
      for (const installedModel of installedModels) {
        const modelSpec = this.getModelSpec(installedModel.id)
        availableModels.push(this.toModel(installedModel.id, installedModel.isValid, modelSpec))
      }
      for (const modelName of ['base.en', 'small.en', 'medium.en']) {
        if (availableModels.some((model) => model.id === modelName)) continue
        availableModels.push(
          this.toModel(
            modelName,
            await this.modelFileService.modelExists(modelName),
            this.getModelSpec(modelName)
          )
        )
      }
    } catch {
      // Model discovery is best-effort; an empty result keeps the setup flow recoverable.
    }
    return availableModels
  }

  async isConfigured(): Promise<boolean> {
    return (await this.getAvailableModels()).some((model) => model.available)
  }

  private toModel(id: string, available: boolean, spec: ModelSpec): TranscriptionModel {
    return {
      id,
      name: spec.name,
      provider: 'local',
      description: spec.description,
      available,
      fileSize: spec.fileSize,
      ramRequired: spec.ramRequired,
      accuracy: spec.accuracy,
      speed: spec.speed,
      hardwareRequirements: { minRamMB: spec.minRamMB, recommended: true }
    }
  }

  private getModelFilePath(modelName: string): string {
    return this.modelFileService.getModelFilePath(modelName)
  }

  private getModelSpec(modelName: string): ModelSpec {
    const specs: Record<string, ModelSpec> = {
      'base.en': {
        name: 'Base English (Local)',
        description: 'Balanced speed and accuracy',
        fileSize: '142 MB',
        ramRequired: '500 MB',
        accuracy: '5-6% WER',
        speed: '16x faster',
        minRamMB: 8 * 1024
      },
      'small.en': {
        name: 'Small English (Local)',
        description: 'Better accuracy, slower processing',
        fileSize: '466 MB',
        ramRequired: '1.0 GB',
        accuracy: '3.05% WER',
        speed: '6x faster',
        minRamMB: 8 * 1024
      },
      'medium.en': {
        name: 'Medium English (Local)',
        description: 'Best local accuracy, requires more RAM',
        fileSize: '1.5 GB',
        ramRequired: '2.6 GB',
        accuracy: '2.5% WER',
        speed: '2.5x faster',
        minRamMB: 16 * 1024
      }
    }
    return (
      specs[modelName] ?? {
        name: `${modelName} (Local)`,
        description: 'Local Whisper model',
        fileSize: 'Unknown',
        ramRequired: 'Unknown',
        accuracy: 'Unknown',
        speed: 'Unknown',
        minRamMB: 4 * 1024
      }
    )
  }

  getSystemRamMB(): number {
    return Math.floor(totalmem() / 1024 / 1024)
  }

  requiresCleaning(): boolean {
    return true
  }

  requiresAiImprovement(): boolean {
    return true
  }
}

export { PartialLocalTranscriptError }

export const parseWhisperTranscript = (stdout: string): string =>
  stdout
    .replace(/\[[^\]]*\]\s*/g, '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*(whisper_|system_info:|main:|loading model)/i.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
