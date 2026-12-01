import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import { createReadStream, createWriteStream, promises as fs } from 'fs'
import https from 'https'
import { join } from 'path'
import { pipeline } from 'stream/promises'

import { ModelFileService } from './ModelFileService'

const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000
const MAX_REDIRECTS = 5

// whisper-cli is built from whisper.cpp v1.5.0. Keep the GGML artifacts at the
// compatible, official repository revision instead of following mutable `main`.
export const WHISPER_CPP_MODEL_REVISION = '80da2d8bfee42b0e836fc3a9890373e5defc00a6'
const whisperModelUrl = (filename: string): string =>
  `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_CPP_MODEL_REVISION}/${filename}`

export interface DownloadProgress {
  modelName: string
  downloaded: number
  total: number
  percentage: number
  speed: number
  eta: number
}

export interface ModelDownloadInfo {
  name: string
  url: string
  expectedSize: number
  sha256: string
  /**
   * Apex domains that own the download. The initial URL and every redirect destination must be
   * HTTPS and sit on one of these apexes (exact host or a label-boundary subdomain).
   *
   * Hugging Face rotates its CDN hostnames without notice — it moved from `cdn-lfs.*` to
   * regional hosts such as `us.aws.cdn.hf.co` — and an exact-origin allowlist turned that
   * server-side change into a total download failure. Suffix matching on HF-controlled apexes
   * survives the rotation while still rejecting look-alike registrations such as `evilhf.co`.
   */
  allowedRedirectApexDomains: readonly string[]
  description: string
  type?: 'whisper'
}

export interface ModelDownloadTransportContext {
  signal: AbortSignal
  timeoutMs: number
  onProgress(downloaded: number, total: number): void
  resume?: {
    offset: number
    etag: string
  }
}

export interface ModelDownloadTransportResult {
  bytes: Uint8Array
  contentLength?: number
  sha256?: string
  redirects?: string[]
  /** Required when an injected transport accepts `context.resume`. */
  rangeStart?: number
  etag?: string
}

export interface ModelDownloadTransport {
  download(
    model: ModelDownloadInfo,
    context: ModelDownloadTransportContext
  ): Promise<ModelDownloadTransportResult>
}

export interface ModelDownloadClock {
  now(): number
}

export interface ModelDownloadServiceOptions {
  modelFileService: ModelFileService
  catalog?: Record<string, ModelDownloadInfo>
  transport?: ModelDownloadTransport
  clock?: ModelDownloadClock
}

export type ModelDownloadErrorCode =
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'NO_NETWORK'
  | 'INSUFFICIENT_SPACE'
  | 'CHECKSUM_MISMATCH'
  | 'UNEXPECTED_SIZE'
  | 'REDIRECT_REJECTED'
  | 'INSTALL_FAILED'
  | 'RESUME_REJECTED'
  | 'UNKNOWN'

export class ModelDownloadError extends Error {
  public constructor(public readonly code: ModelDownloadErrorCode) {
    super(code)
    this.name = 'ModelDownloadError'
  }
}

export interface PartialModelDownload {
  modelName: string
  downloadedBytes: number
  totalBytes: number
}

interface ResumeMetadata {
  version: 1
  modelName: string
  expectedSize: number
  sha256: string
  etag: string
}

/**
 * Hugging Face serves artifacts from `huggingface.co` and from CDN hosts it owns under `hf.co`
 * (`cdn-lfs-us-1.hf.co`, `cas-bridge.xethub.hf.co`, `us.aws.cdn.hf.co`, …). Only these two apexes
 * are trusted; everything else, including HTTP and look-alike domains, is rejected.
 */
const HUGGING_FACE_ALLOWED_APEX_DOMAINS = ['huggingface.co', 'hf.co'] as const

/**
 * Matches an apex domain on a label boundary: `hf.co` accepts `hf.co` and `us.aws.cdn.hf.co`,
 * and rejects `evilhf.co` or `hf.co.attacker.test`.
 */
export const isHostWithinApexDomains = (
  hostname: string,
  apexDomains: readonly string[]
): boolean => {
  const host = hostname.toLowerCase()
  return apexDomains.some((value) => {
    const apex = value.toLowerCase()
    return host === apex || host.endsWith(`.${apex}`)
  })
}

/** Official GGML artifacts compatible with the bundled whisper.cpp v1.5.0 CLI. */
export const WHISPER_MODEL_ARTIFACTS = {
  'base.en': {
    name: 'base.en',
    url: whisperModelUrl('ggml-base.en.bin'),
    expectedSize: 147964211,
    sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
    allowedRedirectApexDomains: HUGGING_FACE_ALLOWED_APEX_DOMAINS,
    description: 'Balanced speed and accuracy',
    type: 'whisper'
  },
  'small.en': {
    name: 'small.en',
    url: whisperModelUrl('ggml-small.en.bin'),
    expectedSize: 487614201,
    sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
    allowedRedirectApexDomains: HUGGING_FACE_ALLOWED_APEX_DOMAINS,
    description: 'Good accuracy, slower processing',
    type: 'whisper'
  },
  'medium.en': {
    name: 'medium.en',
    url: whisperModelUrl('ggml-medium.en.bin'),
    expectedSize: 1533774781,
    sha256: 'cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356',
    allowedRedirectApexDomains: HUGGING_FACE_ALLOWED_APEX_DOMAINS,
    description: 'Best accuracy, slowest processing',
    type: 'whisper'
  }
} satisfies Record<string, ModelDownloadInfo>

export class ModelDownloadService extends EventEmitter {
  private readonly activeDownloads = new Map<string, AbortController>()
  private readonly tempDir: string
  private readonly catalog: Record<string, ModelDownloadInfo>
  private readonly transport?: ModelDownloadTransport
  private readonly clock: ModelDownloadClock

  constructor(private readonly options: ModelDownloadServiceOptions) {
    super()
    this.catalog = options.catalog ?? { ...WHISPER_MODEL_ARTIFACTS }
    this.transport = options.transport
    this.clock = options.clock ?? { now: () => Date.now() }
    this.tempDir = join(options.modelFileService.getModelsDirectory(), 'temp')
  }

  async downloadModel(modelName: string): Promise<string> {
    const model = this.requireModel(modelName)
    if (this.activeDownloads.has(modelName))
      throw new Error('A download for this model is already in progress')
    const temporaryPath = join(this.tempDir, `${modelName}.downloading`)
    const metadataPath = this.getResumeMetadataPath(temporaryPath)
    const controller = new AbortController()
    this.activeDownloads.set(modelName, controller)
    let managesArtifacts = false

    try {
      if (await this.options.modelFileService.modelExists(modelName))
        throw new Error('This model is already installed')
      // A `null` reading means the platform could not report free space. Proceed rather than block
      // on a guess: a genuine disk-full write now fails honestly as INSUFFICIENT_SPACE.
      const availableBytes = await this.options.modelFileService.getAvailableSpace()
      if (availableBytes !== null && availableBytes < model.expectedSize * 1.2) {
        throw this.toSafeDownloadError(new ModelDownloadError('INSUFFICIENT_SPACE'))
      }

      await fs.mkdir(this.tempDir, { recursive: true })
      let resume = await this.readResumablePartial(temporaryPath, model)
      if (!resume) await this.removeDownloadArtifacts(temporaryPath)
      managesArtifacts = true
      if (controller.signal.aborted) throw new ModelDownloadError('CANCELLED')

      if (resume?.offset === model.expectedSize) {
        await this.verifyFile(temporaryPath, model)
        await this.removeIfPresent(metadataPath)
        if (controller.signal.aborted) throw new ModelDownloadError('CANCELLED')
        return temporaryPath
      }

      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await this.downloadWithProgress(model, temporaryPath, controller.signal, resume)
          break
        } catch (error) {
          if (
            resume &&
            error instanceof ModelDownloadError &&
            error.code === 'RESUME_REJECTED' &&
            attempt === 0
          ) {
            await this.removeDownloadArtifacts(temporaryPath)
            this.emit('resume-restarted', { modelName })
            resume = null
            continue
          }
          throw error
        }
      }
      await this.verifyFile(temporaryPath, model)
      await this.removeIfPresent(metadataPath)
      if (controller.signal.aborted) throw new ModelDownloadError('CANCELLED')
      return temporaryPath
    } catch (error) {
      // An explicit cancel is a reset, even if the transport surfaced a generic abort error after
      // writing otherwise resumable metadata. Network and timeout failures may still retain a
      // validated partial for Retry.
      let failure = controller.signal.aborted ? new ModelDownloadError('CANCELLED') : error
      if (!managesArtifacts && !controller.signal.aborted) throw error
      let retainPartial = await this.canRetainPartial(temporaryPath, model, failure)
      if (controller.signal.aborted) {
        failure = new ModelDownloadError('CANCELLED')
        retainPartial = false
      }
      if (!retainPartial) {
        await this.removeDownloadArtifacts(temporaryPath)
      }
      throw this.toSafeDownloadError(failure)
    } finally {
      this.activeDownloads.delete(modelName)
    }
  }

  async installModel(temporaryPath: string, modelName: string): Promise<string> {
    const model = this.requireModel(modelName)
    // Re-verify at the installation boundary so a path cannot be swapped after download.
    await this.verifyFile(temporaryPath, model)
    const finalPath = this.options.modelFileService.getModelFilePath(modelName)
    await fs.mkdir(join(finalPath, '..'), { recursive: true })
    try {
      // The temporary file is inside the model root, so an exclusive hard link publishes the
      // already-verified inode atomically without overwriting a model installed concurrently.
      await fs.link(temporaryPath, finalPath)
    } catch (error) {
      await this.removeIfPresent(temporaryPath)
      throw this.toSafeDownloadError(error)
    }

    await this.removeIfPresent(temporaryPath)
    await this.removeIfPresent(this.getResumeMetadataPath(temporaryPath))
    this.emit('installed', { modelName })
    return finalPath
  }

  async cancelDownload(modelName: string): Promise<boolean> {
    const controller = this.activeDownloads.get(modelName)
    if (!controller) return false
    controller.abort()
    return true
  }

  isDownloadActive(modelName: string): boolean {
    return this.activeDownloads.has(modelName)
  }
  getActiveDownloads(): string[] {
    return [...this.activeDownloads.keys()]
  }

  async uninstallModel(modelName: string): Promise<boolean> {
    this.requireModel(modelName)
    await this.cancelDownload(modelName)
    await this.cleanupModelTempFiles(modelName)
    const deleted = await this.options.modelFileService.deleteModelFile(modelName)
    if (deleted) this.emit('uninstalled', { modelName })
    return deleted
  }

  async cleanupTempFiles(): Promise<void> {
    await this.cleanupDirectory(this.tempDir)
  }

  /**
   * Discards a model's temporary artifact and its resume sidecar. A job abandoned after
   * `downloadModel` resolved but before `installModel` committed owns that artifact, and must
   * leave nothing behind that a later run would treat as resumable.
   */
  async discardDownloadArtifacts(modelName: string): Promise<void> {
    this.requireModel(modelName)
    await this.cleanupModelTempFiles(modelName)
  }

  public async getPartialDownload(modelName: string): Promise<PartialModelDownload | null> {
    const model = this.requireModel(modelName)
    const temporaryPath = join(this.tempDir, `${modelName}.downloading`)
    const resume = await this.readResumablePartial(temporaryPath, model)
    return resume
      ? { modelName, downloadedBytes: resume.offset, totalBytes: model.expectedSize }
      : null
  }

  getAvailableModels(): ModelDownloadInfo[] {
    return Object.values(this.catalog)
  }
  getModelInfo(modelName: string): ModelDownloadInfo | undefined {
    return this.catalog[modelName]
  }

  private async downloadWithProgress(
    model: ModelDownloadInfo,
    destination: string,
    signal: AbortSignal,
    resume: { offset: number; etag: string } | null
  ): Promise<void> {
    if (this.transport)
      return this.downloadWithInjectedTransport(model, destination, signal, resume)
    await this.downloadFromHttps(model, destination, signal, resume)
  }

  private async downloadWithInjectedTransport(
    model: ModelDownloadInfo,
    destination: string,
    signal: AbortSignal,
    resume: { offset: number; etag: string } | null
  ): Promise<void> {
    const startedAt = this.clock.now()
    const result = await this.transport!.download(model, {
      signal,
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      onProgress: (downloaded, total) =>
        this.emitProgress(model.name, downloaded, total, startedAt),
      ...(resume ? { resume } : {})
    })
    if (signal.aborted) throw new ModelDownloadError('CANCELLED')
    const expectedTransferSize = model.expectedSize - (resume?.offset ?? 0)
    if (resume && (result.rangeStart !== resume.offset || result.etag !== resume.etag)) {
      throw new ModelDownloadError('RESUME_REJECTED')
    }
    if (result.contentLength !== undefined && result.contentLength !== expectedTransferSize)
      throw new ModelDownloadError('UNEXPECTED_SIZE')
    if (result.bytes.byteLength !== expectedTransferSize)
      throw new ModelDownloadError('UNEXPECTED_SIZE')
    if (!resume && result.sha256 !== undefined && result.sha256 !== model.sha256)
      throw new ModelDownloadError('CHECKSUM_MISMATCH')
    this.assertRedirects(model, result.redirects ?? [])
    if (resume) await fs.appendFile(destination, result.bytes)
    else await fs.writeFile(destination, result.bytes, { flag: 'wx' })
    this.emitProgress(model.name, model.expectedSize, model.expectedSize, startedAt)
  }

  private async downloadFromHttps(
    model: ModelDownloadInfo,
    destination: string,
    signal: AbortSignal,
    resume: { offset: number; etag: string } | null
  ): Promise<void> {
    const response = await this.requestFollowingAllowedRedirects(model, signal, resume)
    if (!resume && response.statusCode !== 200) {
      response.resume()
      throw new ModelDownloadError('UNEXPECTED_SIZE')
    }
    if (resume && response.statusCode === 200) {
      response.resume()
      throw new ModelDownloadError('RESUME_REJECTED')
    }
    if (resume && response.statusCode !== 206) {
      response.resume()
      throw new ModelDownloadError('RESUME_REJECTED')
    }
    const headerLength = response.headers['content-length']
    const expectedTransferSize = model.expectedSize - (resume?.offset ?? 0)
    if (
      headerLength === undefined ||
      !/^\d+$/.test(headerLength) ||
      Number(headerLength) !== expectedTransferSize
    ) {
      response.resume()
      throw new ModelDownloadError(resume ? 'RESUME_REJECTED' : 'UNEXPECTED_SIZE')
    }
    const responseEtag = this.getHeader(response.headers.etag)
    if (resume) {
      const contentRange = this.getHeader(response.headers['content-range'])
      const expectedRange = `bytes ${resume.offset}-${model.expectedSize - 1}/${model.expectedSize}`
      if (contentRange !== expectedRange || responseEtag !== resume.etag) {
        response.resume()
        throw new ModelDownloadError('RESUME_REJECTED')
      }
    } else if (
      this.getHeader(response.headers['accept-ranges'])?.toLowerCase() === 'bytes' &&
      responseEtag &&
      this.isStrongEtag(responseEtag)
    ) {
      await this.writeResumeMetadata(destination, model, responseEtag)
    }
    const startedAt = this.clock.now()
    let downloaded = resume?.offset ?? 0
    response.on('data', (chunk: Buffer) => {
      downloaded += chunk.length
      if (downloaded > model.expectedSize) response.destroy(new Error('unexpected size'))
      this.emitProgress(model.name, downloaded, model.expectedSize, startedAt)
    })
    try {
      await pipeline(response, createWriteStream(destination, { flags: resume ? 'a' : 'wx' }))
    } catch (error) {
      if (signal.aborted) throw new ModelDownloadError('CANCELLED')
      if (error instanceof ModelDownloadError) throw error
      // A full disk fails the write stream, not the socket. Reporting it as a network problem
      // would both mislead the user and retain a partial that can never be completed.
      if (this.isOutOfSpaceError(error)) throw new ModelDownloadError('INSUFFICIENT_SPACE')
      throw new ModelDownloadError('NO_NETWORK')
    }
    if (signal.aborted) throw new ModelDownloadError('CANCELLED')
    if (downloaded !== model.expectedSize) throw new ModelDownloadError('UNEXPECTED_SIZE')
  }

  private async requestFollowingAllowedRedirects(
    model: ModelDownloadInfo,
    signal: AbortSignal,
    resume: { offset: number; etag: string } | null
  ): Promise<import('http').IncomingMessage> {
    let current = new URL(model.url)
    this.assertAllowedUrl(model, current)
    const seen = new Set<string>()
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      if (seen.has(current.href)) throw new Error('redirect rejected')
      seen.add(current.href)
      const response = await new Promise<import('http').IncomingMessage>((resolve, reject) => {
        const request = resume
          ? https.get(
              current,
              {
                headers: {
                  Range: `bytes=${resume.offset}-`,
                  'If-Range': resume.etag
                }
              },
              resolve
            )
          : https.get(current, resolve)
        const abort = (): void => {
          request.destroy(new ModelDownloadError('CANCELLED'))
        }
        signal.addEventListener('abort', abort, { once: true })
        request.setTimeout(DOWNLOAD_TIMEOUT_MS, () =>
          request.destroy(new ModelDownloadError('TIMEOUT'))
        )
        request.once('error', reject)
      })
      if (response.statusCode && [301, 302, 303, 307, 308].includes(response.statusCode)) {
        const location = response.headers.location
        response.resume()
        if (!location) throw new Error('redirect rejected')
        current = new URL(location, current)
        this.assertAllowedUrl(model, current)
        continue
      }
      if (response.statusCode !== 200 && response.statusCode !== 206) {
        response.resume()
        throw new ModelDownloadError('NO_NETWORK')
      }
      return response
    }
    throw new Error('redirect rejected')
  }

  private assertAllowedUrl(model: ModelDownloadInfo, value: URL): void {
    if (
      value.protocol !== 'https:' ||
      value.username ||
      value.password ||
      !isHostWithinApexDomains(value.hostname, model.allowedRedirectApexDomains)
    ) {
      throw new ModelDownloadError('REDIRECT_REJECTED')
    }
  }

  private assertRedirects(model: ModelDownloadInfo, redirects: readonly string[]): void {
    for (const redirect of redirects) this.assertAllowedUrl(model, new URL(redirect))
  }

  private emitProgress(
    modelName: string,
    downloaded: number,
    total: number,
    startedAt: number
  ): void {
    const elapsed = Math.max((this.clock.now() - startedAt) / 1000, 0.001)
    const speed = downloaded / elapsed
    this.emit('progress', {
      modelName,
      downloaded,
      total,
      percentage: Math.round((downloaded / total) * 100),
      speed: Math.round(speed),
      eta: speed > 0 ? Math.max(0, Math.round((total - downloaded) / speed)) : 0
    } satisfies DownloadProgress)
  }

  private async verifyFile(filePath: string, model: ModelDownloadInfo): Promise<void> {
    const stats = await fs.stat(filePath)
    if (stats.size !== model.expectedSize || (await this.sha256File(filePath)) !== model.sha256)
      throw new ModelDownloadError('CHECKSUM_MISMATCH')
    if (!(await this.options.modelFileService.validateModelFile(filePath)))
      throw new ModelDownloadError('CHECKSUM_MISMATCH')
  }

  private async sha256File(filePath: string): Promise<string> {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(filePath)) hash.update(chunk)
    return hash.digest('hex')
  }

  private requireModel(modelName: string): ModelDownloadInfo {
    const model = this.catalog[modelName]
    if (!model) throw new Error('Unknown model')
    return model
  }

  private async cleanupModelTempFiles(modelName: string): Promise<void> {
    await Promise.all(
      [join(this.tempDir, `${modelName}.downloading`)].map((filePath) =>
        this.removeDownloadArtifacts(filePath)
      )
    )
  }

  private async cleanupDirectory(directory: string): Promise<void> {
    try {
      const names = new Set(await fs.readdir(directory))
      for (const name of names) {
        // A sidecar whose partial is gone can never resume anything, so it is pure leftover.
        if (name.endsWith('.resume.json')) {
          const partialName = name.slice(0, -'.resume.json'.length)
          // A download started while this sweep runs owns its artifacts; the check sits directly
          // before the unlink because every earlier await is a window for such a start.
          if (this.hasActiveDownloadForArtifact(partialName)) continue
          if (!names.has(partialName)) await this.removeIfPresent(join(directory, name))
          continue
        }
        if (!name.endsWith('.downloading')) continue
        const modelName = name.slice(0, -'.downloading'.length)
        const model = this.catalog[modelName]
        const temporaryPath = join(directory, name)
        if (!model || !(await this.readResumablePartial(temporaryPath, model))) {
          if (this.activeDownloads.has(modelName)) continue
          await this.removeDownloadArtifacts(temporaryPath)
        }
      }
    } catch {
      /* a missing temporary directory is harmless */
    }
  }

  /** Whether the `<model>.downloading` artifact named here belongs to an in-flight download. */
  private hasActiveDownloadForArtifact(partialName: string): boolean {
    if (!partialName.endsWith('.downloading')) return false
    return this.activeDownloads.has(partialName.slice(0, -'.downloading'.length))
  }

  private async removeIfPresent(filePath: string): Promise<void> {
    await fs.unlink(filePath).catch(() => undefined)
  }

  private getResumeMetadataPath(temporaryPath: string): string {
    return `${temporaryPath}.resume.json`
  }

  private async removeDownloadArtifacts(temporaryPath: string): Promise<void> {
    await Promise.all([
      this.removeIfPresent(temporaryPath),
      this.removeIfPresent(this.getResumeMetadataPath(temporaryPath))
    ])
  }

  private async writeResumeMetadata(
    temporaryPath: string,
    model: ModelDownloadInfo,
    etag: string
  ): Promise<void> {
    const metadata: ResumeMetadata = {
      version: 1,
      modelName: model.name,
      expectedSize: model.expectedSize,
      sha256: model.sha256,
      etag
    }
    await fs.writeFile(this.getResumeMetadataPath(temporaryPath), JSON.stringify(metadata), {
      flag: 'w',
      mode: 0o600
    })
  }

  private async readResumablePartial(
    temporaryPath: string,
    model: ModelDownloadInfo
  ): Promise<{ offset: number; etag: string } | null> {
    try {
      const [stats, rawMetadata] = await Promise.all([
        fs.stat(temporaryPath),
        fs.readFile(this.getResumeMetadataPath(temporaryPath), 'utf8')
      ])
      const value: unknown = JSON.parse(rawMetadata)
      if (!value || typeof value !== 'object') return null
      const metadata = value as Partial<ResumeMetadata>
      if (
        metadata.version !== 1 ||
        metadata.modelName !== model.name ||
        metadata.expectedSize !== model.expectedSize ||
        metadata.sha256 !== model.sha256 ||
        typeof metadata.etag !== 'string' ||
        !this.isStrongEtag(metadata.etag) ||
        stats.size <= 0 ||
        stats.size > model.expectedSize
      ) {
        return null
      }
      return { offset: stats.size, etag: metadata.etag }
    } catch {
      return null
    }
  }

  private async canRetainPartial(
    temporaryPath: string,
    model: ModelDownloadInfo,
    error: unknown
  ): Promise<boolean> {
    const code = error instanceof ModelDownloadError ? error.code : 'UNKNOWN'
    if (code !== 'NO_NETWORK' && code !== 'TIMEOUT' && code !== 'UNKNOWN') return false
    const partial = await this.readResumablePartial(temporaryPath, model)
    return partial !== null && partial.offset < model.expectedSize
  }

  /** Node reports a full filesystem as an `ENOSPC` errno on the failing stream. */
  private isOutOfSpaceError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOSPC'
  }

  private getHeader(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value
  }

  private isStrongEtag(value: string): boolean {
    return /^"[^"\r\n]+"$/.test(value)
  }

  private toSafeDownloadError(error: unknown): Error {
    const code =
      error instanceof ModelDownloadError
        ? error.code
        : error instanceof Error && error.message === 'timeout'
          ? 'TIMEOUT'
          : error instanceof Error && error.message === 'cancelled'
            ? 'CANCELLED'
            : 'UNKNOWN'
    const messages: Record<ModelDownloadErrorCode, string> = {
      CANCELLED: 'Download cancelled',
      TIMEOUT: 'Model download timed out',
      NO_NETWORK: 'Model download failed',
      INSUFFICIENT_SPACE: 'Insufficient disk space for this model download',
      CHECKSUM_MISMATCH: 'Downloaded model failed integrity verification',
      UNEXPECTED_SIZE: 'Downloaded model has an unexpected size',
      REDIRECT_REJECTED: 'Model download redirect was rejected',
      INSTALL_FAILED: 'Model installation failed',
      RESUME_REJECTED: 'The server could not safely resume this model download',
      UNKNOWN: 'Model download failed'
    }
    const safe = new ModelDownloadError(code)
    safe.message = messages[code]
    return safe
  }
}
