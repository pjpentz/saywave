import { app } from 'electron'
import { existsSync } from 'fs'
import { createRequire } from 'module'
import { join } from 'path'

import type {
  CaptureFormat,
  MicrophoneCaptureHandlers,
  MicrophoneCapturePort
} from './MicrophoneCapturePort'

type UnitCallback = (status: number, sampleRate: number) => void

/**
 * The surface of `resources/native/microphone-capture.node`; see
 * `native/macos/MicrophoneCapture.mm`. `start` returns the generation token its
 * audio and events carry; the unit looks up the latest callbacks when it
 * delivers, so the token is what ties a message to the take that produced it.
 */
export interface MicrophoneCaptureModule {
  /** Optional while a developer still has an older locally built helper. */
  getDefaultInputName?(): string | null
  prepare(callback: UnitCallback): void
  start(
    onAudio: (pcm: Buffer, generation: number) => void,
    onEvent: (event: string, generation: number) => void,
    callback: UnitCallback
  ): number
  stop(): number
  dispose(): void
}

export interface NativeMicrophoneCapturePortOptions {
  loadModule?: () => MicrophoneCaptureModule | null
  setTimeout?: (callback: () => void, milliseconds: number) => unknown
  clearTimeout?: (handle: unknown) => void
  /** Bounds how long a stop waits for the unit's drained marker before it is treated as failed. */
  drainTimeoutMs?: number
}

const DEFAULT_DRAIN_TIMEOUT_MS = 2000

const requireFromMain = createRequire(import.meta.url)

const loadPackagedModule = (): MicrophoneCaptureModule | null => {
  const relativePath = join('resources', 'native', 'microphone-capture.node')
  const candidates = [
    join(app.getAppPath(), relativePath),
    join(process.resourcesPath, 'app.asar.unpacked', relativePath),
    join(process.resourcesPath, relativePath)
  ]
  const modulePath = candidates.find((candidate) => existsSync(candidate))
  if (!modulePath) return null
  return requireFromMain(modulePath) as MicrophoneCaptureModule
}

/**
 * Bridges the native Voice Processing unit to the capture seam. Every operation
 * runs through one queue: a start issued during the launch warm-up waits for it,
 * a stop waits for the start it follows, and disposal runs only after whatever
 * is in flight has completed, so a late native completion never meets a
 * released unit. Only status codes cross into error messages.
 */
export class NativeMicrophoneCapturePort implements MicrophoneCapturePort {
  private module: MicrophoneCaptureModule | null | undefined
  private handlers: MicrophoneCaptureHandlers | null = null
  private resolveDrained: (() => void) | null = null
  /** Generation of the take in progress; messages from any other take are ignored. */
  private activeGeneration: number | null = null
  private prepared = false
  private disposed = false
  private queue: Promise<unknown> = Promise.resolve()
  private readonly loadModule: () => MicrophoneCaptureModule | null
  private readonly setTimer: (callback: () => void, milliseconds: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private readonly drainTimeoutMs: number

  public constructor(options: NativeMicrophoneCapturePortOptions = {}) {
    this.loadModule = options.loadModule ?? loadPackagedModule
    this.setTimer =
      options.setTimeout ?? ((callback, milliseconds) => setTimeout(callback, milliseconds))
    this.clearTimer = options.clearTimeout ?? ((handle) => clearTimeout(handle as NodeJS.Timeout))
    this.drainTimeoutMs = options.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS
  }

  /** Returns the system default input's display name without opening the device. */
  public getDefaultMicrophoneName(): string | null {
    const name = this.loadModuleIfAvailable()?.getDefaultInputName?.()
    if (typeof name !== 'string') return null
    const normalized = name.trim()
    return normalized ? normalized.slice(0, 200) : null
  }

  public prepare(): Promise<void> {
    return this.enqueue(async () => {
      this.assertUsable()
      if (this.prepared) return
      const module = this.requireModule()
      const status = await new Promise<number>((resolve) => module.prepare((code) => resolve(code)))
      if (status !== 0) {
        throw new Error(`Native microphone capture could not be prepared (${status})`)
      }
      this.prepared = true
    })
  }

  public start(handlers: MicrophoneCaptureHandlers): Promise<CaptureFormat> {
    return this.enqueue(async () => {
      this.assertUsable()
      const module = this.requireModule()
      if (this.handlers) throw new Error('Native microphone capture is already running')
      this.handlers = handlers
      let result: { status: number; sampleRate: number }
      try {
        result = await new Promise((resolve, reject) => {
          try {
            this.activeGeneration = module.start(
              (pcm, generation) => this.handleAudio(pcm, generation),
              (event, generation) => this.handleEvent(event, generation),
              (status, sampleRate) => resolve({ status, sampleRate })
            )
          } catch (error) {
            reject(error)
          }
        })
      } catch (error) {
        this.handlers = null
        this.activeGeneration = null
        throw error
      }
      if (result.status !== 0) {
        this.handlers = null
        this.activeGeneration = null
        throw new Error(`Native microphone capture could not start (${result.status})`)
      }
      this.prepared = true
      return { sampleRate: result.sampleRate }
    })
  }

  /**
   * Resolves only once the unit reported its queue drained. A refused stop or a
   * drain that never arrives rejects: the device may still be open, and the
   * caller must not treat the take as released.
   */
  public stop(): Promise<void> {
    return this.enqueue(async () => {
      const module = this.module
      if (!module || !this.handlers) return
      const drained = new Promise<void>((resolve) => {
        this.resolveDrained = resolve
      })
      const status = module.stop()
      let timer: unknown = null
      const timedOut = new Promise<never>((_resolve, reject) => {
        timer = this.setTimer(
          () => reject(new Error('Native microphone capture did not drain in time')),
          this.drainTimeoutMs
        )
      })
      try {
        await Promise.race([drained, timedOut])
      } finally {
        // Whatever is still queued from this take stays tied to its generation
        // and is dropped; only the next start can make a message current again.
        this.clearTimer(timer)
        this.resolveDrained = null
        this.handlers = null
        this.activeGeneration = null
      }
      if (status !== 0) throw new Error(`Native microphone capture could not stop (${status})`)
    })
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    void this.enqueue(async () => {
      this.handlers = null
      this.activeGeneration = null
      this.resolveDrained?.()
      this.resolveDrained = null
      try {
        this.module?.dispose()
      } catch {
        console.warn('[Capture] Native microphone capture could not be released at quit')
      }
      this.prepared = false
    })
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation)
    this.queue = run.catch(() => undefined)
    return run
  }

  private assertUsable(): void {
    if (this.disposed) throw new Error('Native microphone capture has been released')
  }

  private handleAudio(pcm: Buffer, generation: number): void {
    if (generation !== this.activeGeneration) return
    this.handlers?.onAudio(pcm)
  }

  private handleEvent(event: string, generation: number): void {
    if (generation !== this.activeGeneration) return
    if (event === 'drained') {
      const resolve = this.resolveDrained
      this.resolveDrained = null
      resolve?.()
      return
    }
    if (this.disposed) return
    if (event === 'input-lost') this.handlers?.onInputLoss()
    else if (event === 'default-input-changed') this.handlers?.onDefaultInputChanged()
  }

  private requireModule(): MicrophoneCaptureModule {
    const module = this.loadModuleIfAvailable()
    if (!module) throw new Error('Native microphone capture module is unavailable')
    return module
  }

  private loadModuleIfAvailable(): MicrophoneCaptureModule | null {
    if (this.module !== undefined) return this.module
    try {
      this.module = this.loadModule()
    } catch {
      this.module = null
    }
    return this.module
  }
}
