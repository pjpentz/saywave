import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'

import { ModelFileService } from '../src/main/services/ModelFileService.ts'
import {
  ModelDownloadService,
  WHISPER_CPP_MODEL_REVISION,
  WHISPER_MODEL_ARTIFACTS,
  type ModelDownloadInfo,
  type ModelDownloadTransport
} from '../src/main/services/ModelDownloadService.ts'

const roots: string[] = []
const root = (): string => {
  const value = mkdtempSync(join(tmpdir(), 'saywave-model-download-'))
  roots.push(value)
  return value
}
test.after(() => roots.forEach((value) => rmSync(value, { recursive: true, force: true })))

const checksum = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const fixtureBytes = new Uint8Array([1, 2, 3, 4])
const catalog = (): Record<string, ModelDownloadInfo> => ({
  'base.en': {
    name: 'base.en',
    url: 'https://catalog.invalid/base.en',
    expectedSize: fixtureBytes.byteLength,
    sha256: checksum(fixtureBytes),
    allowedRedirectApexDomains: ['catalog.invalid'],
    description: 'base test model',
    type: 'whisper'
  }
})
const createFiles = (modelsDirectory: string): ModelFileService =>
  new ModelFileService({ modelsDirectory, validator: { validate: async () => true } })

test('pins every exposed artifact to an exact size, immutable revision, and SHA-256', () => {
  assert.equal(WHISPER_CPP_MODEL_REVISION, '80da2d8bfee42b0e836fc3a9890373e5defc00a6')
  assert.deepEqual(Object.keys(WHISPER_MODEL_ARTIFACTS), ['base.en', 'small.en', 'medium.en'])
  for (const [name, artifact] of Object.entries(WHISPER_MODEL_ARTIFACTS)) {
    assert.equal(artifact.url.includes(`/resolve/${WHISPER_CPP_MODEL_REVISION}/`), true)
    assert.equal(Number.isSafeInteger(artifact.expectedSize), true)
    assert.match(artifact.sha256, /^[a-f0-9]{64}$/)
    assert.deepEqual([...artifact.allowedRedirectApexDomains], ['huggingface.co', 'hf.co'])
    assert.equal(name.length > 0, true)
    assert.equal(artifact.type, 'whisper')
  }
})

test('downloads checksum-verified bytes, then atomically installs only a second verified artifact', async () => {
  const modelsDirectory = root()
  const transport: ModelDownloadTransport = {
    async download(_model, context) {
      assert.equal(context.timeoutMs, 30 * 60 * 1000)
      context.onProgress(2, 4)
      return { bytes: fixtureBytes, contentLength: 4, sha256: checksum(fixtureBytes) }
    }
  }
  const service = new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: catalog(),
    transport,
    clock: { now: () => 1_000 }
  })
  const progress: number[] = []
  service.on('progress', (event) => progress.push(event.percentage))

  const temporary = await service.downloadModel('base.en')
  assert.equal(existsSync(temporary), true)
  const installed = await service.installModel(temporary, 'base.en')
  assert.equal(existsSync(temporary), false)
  assert.equal(existsSync(installed), true)
  assert.deepEqual(progress, [50, 100])
})

test('cancellation is registered before download preflight can yield', async () => {
  const modelsDirectory = root()
  const files = createFiles(modelsDirectory)
  const originalModelExists = files.modelExists.bind(files)
  let preflightStarted!: () => void
  const preflightStartedPromise = new Promise<void>((resolve) => {
    preflightStarted = resolve
  })
  let releasePreflight!: () => void
  const preflightGate = new Promise<void>((resolve) => {
    releasePreflight = resolve
  })
  files.modelExists = async (modelName: string): Promise<boolean> => {
    preflightStarted()
    await preflightGate
    return await originalModelExists(modelName)
  }
  let transportStarted = false
  const service = new ModelDownloadService({
    modelFileService: files,
    catalog: catalog(),
    transport: {
      async download() {
        transportStarted = true
        return { bytes: fixtureBytes, contentLength: 4, sha256: checksum(fixtureBytes) }
      }
    }
  })

  const pending = service.downloadModel('base.en')
  await preflightStartedPromise
  assert.equal(await service.cancelDownload('base.en'), true)
  releasePreflight()
  await assert.rejects(pending, /cancelled/)

  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  assert.equal(transportStarted, false)
  assert.equal(existsSync(partialPath), false)
  assert.equal(existsSync(`${partialPath}.resume.json`), false)
  assert.equal(existsSync(join(modelsDirectory, 'ggml-base.en.bin')), false)
})

test('an exclusive install preserves a destination created by another operation', async () => {
  const modelsDirectory = root()
  const service = new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: catalog()
  })
  const temporaryPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  const finalPath = join(modelsDirectory, 'ggml-base.en.bin')
  mkdirSync(join(modelsDirectory, 'temp'), { recursive: true })
  writeFileSync(temporaryPath, fixtureBytes)
  writeFileSync(finalPath, 'concurrent valid model')

  await assert.rejects(service.installModel(temporaryPath, 'base.en'), /Model download failed/)
  assert.equal(readFileSync(finalPath, 'utf8'), 'concurrent valid model')
  assert.equal(existsSync(temporaryPath), false)
})

test('rejects wrong checksum, exact-size mismatches, unsafe redirects, and leaves no partial artifact', async () => {
  const checks: Array<{ result: ReturnType<ModelDownloadTransport['download']>; message: RegExp }> =
    [
      {
        result: Promise.resolve({ bytes: fixtureBytes, contentLength: 4, sha256: '0'.repeat(64) }),
        message: /integrity/
      },
      {
        result: Promise.resolve({
          bytes: new Uint8Array([1, 2, 3]),
          contentLength: 3,
          sha256: checksum(new Uint8Array([1, 2, 3]))
        }),
        message: /unexpected size/
      },
      {
        result: Promise.resolve({
          bytes: fixtureBytes,
          contentLength: 4,
          sha256: checksum(fixtureBytes),
          redirects: ['http://catalog.invalid/file']
        }),
        message: /redirect/
      },
      {
        result: Promise.resolve({
          bytes: fixtureBytes,
          contentLength: 4,
          sha256: checksum(fixtureBytes),
          redirects: ['https://hostile.invalid/file']
        }),
        message: /redirect/
      }
    ]
  for (const check of checks) {
    const modelsDirectory = root()
    const service = new ModelDownloadService({
      modelFileService: createFiles(modelsDirectory),
      catalog: catalog(),
      transport: { download: async () => check.result }
    })
    await assert.rejects(service.downloadModel('base.en'), check.message)
    assert.equal(existsSync(join(modelsDirectory, 'temp', 'base.en.downloading')), false)
  }
})

const huggingFaceCatalog = (): Record<string, ModelDownloadInfo> => ({
  'base.en': {
    ...catalog()['base.en'],
    url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_CPP_MODEL_REVISION}/ggml-base.en.bin`,
    allowedRedirectApexDomains: ['huggingface.co', 'hf.co']
  }
})
const redirectingService = (modelsDirectory: string, redirect: string): ModelDownloadService =>
  new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: huggingFaceCatalog(),
    transport: {
      download: async () => ({
        bytes: fixtureBytes,
        contentLength: fixtureBytes.byteLength,
        sha256: checksum(fixtureBytes),
        redirects: [redirect]
      })
    }
  })

test('accepts rotated Hugging Face CDN hosts on the trusted apexes', async () => {
  const accepted = [
    'https://us.aws.cdn.hf.co/xet-bridge-us/abc/ggml-base.en.bin',
    'https://cas-bridge.xethub.hf.co/xet-bridge-us/abc/ggml-base.en.bin',
    'https://cdn-lfs-us-1.hf.co/repos/abc/ggml-base.en.bin',
    'https://hf.co/repos/abc/ggml-base.en.bin',
    'https://cdn-lfs.huggingface.co/repos/abc/ggml-base.en.bin',
    'https://HUGGINGFACE.CO/ggerganov/whisper.cpp/resolve/abc/ggml-base.en.bin'
  ]
  for (const redirect of accepted) {
    const temporary = await redirectingService(root(), redirect).downloadModel('base.en')
    assert.equal(existsSync(temporary), true)
  }
})

test('rejects look-alike apexes, deeper suffixes, credentials, and non-TLS redirects', async () => {
  const credentialedRedirect = new URL('https://us.aws.cdn.hf.co/ggml-base.en.bin')
  credentialedRedirect.username = 'fixture-user'
  credentialedRedirect.password = 'fixture-password'
  const rejected = [
    'https://evilhf.co/ggml-base.en.bin',
    'https://nothuggingface.co/ggml-base.en.bin',
    'https://hf.co.attacker.invalid/ggml-base.en.bin',
    'https://cdn.hf.co.attacker.invalid/ggml-base.en.bin',
    'https://huggingface.co.attacker.invalid/ggml-base.en.bin',
    'https://attacker.invalid/ggml-base.en.bin',
    credentialedRedirect.toString(),
    'http://us.aws.cdn.hf.co/ggml-base.en.bin'
  ]
  for (const redirect of rejected) {
    const modelsDirectory = root()
    await assert.rejects(
      redirectingService(modelsDirectory, redirect).downloadModel('base.en'),
      /redirect/
    )
    assert.equal(existsSync(join(modelsDirectory, 'temp', 'base.en.downloading')), false)
  }
})

test('cancellation, duplicate requests, timeout, and stale temporary files are cleaned up', async () => {
  const modelsDirectory = root()
  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  let started!: () => void
  const startedPromise = new Promise<void>((resolve) => {
    started = resolve
  })
  const waiting: ModelDownloadTransport = {
    download(_model, context) {
      mkdirSync(join(modelsDirectory, 'temp'), { recursive: true })
      writeFileSync(partialPath, fixtureBytes.slice(0, 2))
      writeFileSync(
        `${partialPath}.resume.json`,
        JSON.stringify({
          version: 1,
          modelName: 'base.en',
          expectedSize: fixtureBytes.byteLength,
          sha256: checksum(fixtureBytes),
          etag: '"fixture-v1"'
        })
      )
      started()
      return new Promise((_, reject) =>
        context.signal.addEventListener('abort', () => reject(new Error('cancelled')))
      )
    }
  }
  const service = new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: catalog(),
    transport: waiting
  })
  const pending = service.downloadModel('base.en')
  await startedPromise
  await assert.rejects(service.downloadModel('base.en'), /already in progress/)
  assert.equal(await service.cancelDownload('base.en'), true)
  await assert.rejects(pending, /cancelled/)
  assert.equal(existsSync(partialPath), false)
  assert.equal(existsSync(`${partialPath}.resume.json`), false)
  assert.equal(existsSync(join(modelsDirectory, 'ggml-base.en.bin')), false)

  writeFileSync(join(modelsDirectory, 'temp', 'stale.downloading'), 'stale')
  await service.cleanupTempFiles()
  assert.equal(existsSync(join(modelsDirectory, 'temp', 'stale.downloading')), false)

  const timeout = new ModelDownloadService({
    modelFileService: createFiles(root()),
    catalog: catalog(),
    transport: {
      async download() {
        throw new Error('timeout')
      }
    }
  })
  await assert.rejects(timeout.downloadModel('base.en'), /timed out/)
})

test('validated partials resume through injected transport and unsafe resume falls back once', async () => {
  const modelsDirectory = root()
  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  mkdirSync(join(modelsDirectory, 'temp'), { recursive: true })
  writeFileSync(partialPath, fixtureBytes.slice(0, 2))
  writeFileSync(
    `${partialPath}.resume.json`,
    JSON.stringify({
      version: 1,
      modelName: 'base.en',
      expectedSize: 4,
      sha256: checksum(fixtureBytes),
      etag: '"fixture-v1"'
    })
  )
  let calls = 0
  let restarts = 0
  const service = new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: catalog(),
    transport: {
      async download(_model, context) {
        calls += 1
        if (calls === 1) {
          assert.deepEqual(context.resume, { offset: 2, etag: '"fixture-v1"' })
          // A full response to a Range request is not safe to append.
          return { bytes: fixtureBytes, contentLength: 4 }
        }
        assert.equal(context.resume, undefined)
        return { bytes: fixtureBytes, contentLength: 4, sha256: checksum(fixtureBytes) }
      }
    }
  })
  service.on('resume-restarted', () => {
    restarts += 1
  })

  const completed = await service.downloadModel('base.en')
  assert.equal(calls, 2)
  assert.equal(restarts, 1)
  assert.deepEqual(readFileSync(completed), Buffer.from(fixtureBytes))
  assert.equal(existsSync(`${partialPath}.resume.json`), false)
})

test('production resume sends Range and strong If-Range and validates exact Content-Range', async () => {
  const modelsDirectory = root()
  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  mkdirSync(join(modelsDirectory, 'temp'), { recursive: true })
  writeFileSync(partialPath, fixtureBytes.slice(0, 2))
  writeFileSync(
    `${partialPath}.resume.json`,
    JSON.stringify({
      version: 1,
      modelName: 'base.en',
      expectedSize: 4,
      sha256: checksum(fixtureBytes),
      etag: '"fixture-v1"'
    })
  )

  const originalGet = https.get
  let headers: Record<string, string> | undefined
  const request = new EventEmitter() as EventEmitter & {
    destroy(error?: Error): void
    setTimeout(): void
  }
  request.destroy = (error?: Error): void => {
    if (error) request.emit('error', error)
  }
  request.setTimeout = (): void => undefined
  https.get = ((
    _url: URL,
    options: { headers?: Record<string, string> },
    callback: (response: PassThrough) => void
  ) => {
    headers = options.headers
    const response = new PassThrough() as PassThrough & {
      statusCode: number
      headers: Record<string, string>
    }
    response.statusCode = 206
    response.headers = {
      'content-length': '2',
      'content-range': 'bytes 2-3/4',
      etag: '"fixture-v1"'
    }
    callback(response)
    process.nextTick(() => response.end(Buffer.from(fixtureBytes.slice(2))))
    return request
  }) as typeof https.get

  try {
    const service = new ModelDownloadService({
      modelFileService: createFiles(modelsDirectory),
      catalog: catalog()
    })
    const completed = await service.downloadModel('base.en')
    assert.deepEqual(headers, { Range: 'bytes=2-', 'If-Range': '"fixture-v1"' })
    assert.deepEqual(readFileSync(completed), Buffer.from(fixtureBytes))
  } finally {
    https.get = originalGet
  }
})

test('a disk-full write fails as insufficient space and leaves no resumable partial', async () => {
  const modelsDirectory = root()
  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  const originalGet = https.get
  const request = new EventEmitter() as EventEmitter & {
    destroy(error?: Error): void
    setTimeout(): void
  }
  request.destroy = (error?: Error): void => {
    if (error) request.emit('error', error)
  }
  request.setTimeout = (): void => undefined
  https.get = ((_url: URL, callback: (response: PassThrough) => void) => {
    const response = new PassThrough() as PassThrough & {
      statusCode: number
      headers: Record<string, string>
    }
    response.statusCode = 200
    // A strong ETag on a range-capable response is what makes the service write a resume sidecar.
    response.headers = {
      'content-length': String(fixtureBytes.byteLength),
      'accept-ranges': 'bytes',
      etag: '"fixture-v1"'
    }
    // Failing only once the service is consuming the body keeps the ENOSPC surfacing through the
    // pipeline it installs, exactly as a full disk would.
    response.on('newListener', (event: string) => {
      if (event !== 'data') return
      process.nextTick(() => {
        response.write(Buffer.from(fixtureBytes.slice(0, 2)))
        response.destroy(Object.assign(new Error('write failed'), { code: 'ENOSPC' }))
      })
    })
    callback(response)
    return request
  }) as typeof https.get

  try {
    const service = new ModelDownloadService({
      modelFileService: createFiles(modelsDirectory),
      catalog: catalog()
    })
    await assert.rejects(service.downloadModel('base.en'), /Insufficient disk space/)
  } finally {
    https.get = originalGet
  }
  assert.equal(existsSync(partialPath), false)
  assert.equal(existsSync(`${partialPath}.resume.json`), false)
  assert.equal(existsSync(join(modelsDirectory, 'ggml-base.en.bin')), false)
})

test('an unknown free-space reading proceeds while a known shortfall still refuses', async () => {
  const modelsDirectory = root()
  const files = createFiles(modelsDirectory)
  const transport: ModelDownloadTransport = {
    async download() {
      return { bytes: fixtureBytes, contentLength: 4, sha256: checksum(fixtureBytes) }
    }
  }
  const service = new ModelDownloadService({
    modelFileService: files,
    catalog: catalog(),
    transport
  })

  files.getAvailableSpace = async () => 1
  await assert.rejects(service.downloadModel('base.en'), /Insufficient disk space/)

  files.getAvailableSpace = async () => null
  const temporary = await service.downloadModel('base.en')
  assert.equal(existsSync(temporary), true)
})

test('cleanup retains only sidecar-validated resumable partials', async () => {
  const modelsDirectory = root()
  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  mkdirSync(join(modelsDirectory, 'temp'), { recursive: true })
  writeFileSync(partialPath, fixtureBytes.slice(0, 2))
  writeFileSync(
    `${partialPath}.resume.json`,
    JSON.stringify({
      version: 1,
      modelName: 'base.en',
      expectedSize: 4,
      sha256: checksum(fixtureBytes),
      etag: '"fixture-v1"'
    })
  )
  const invalidPath = join(modelsDirectory, 'temp', 'unknown.downloading')
  writeFileSync(invalidPath, 'unsafe partial')
  const orphanSidecar = join(modelsDirectory, 'temp', 'small.en.downloading.resume.json')
  writeFileSync(orphanSidecar, '{}')

  const service = new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: catalog()
  })
  await service.cleanupTempFiles()
  assert.equal(existsSync(partialPath), true)
  assert.equal(existsSync(`${partialPath}.resume.json`), true)
  assert.equal(existsSync(invalidPath), false)
  assert.equal(existsSync(orphanSidecar), false)
})

test('the temp sweep never removes artifacts owned by an in-flight download', async () => {
  const modelsDirectory = root()
  let releaseTransport!: () => void
  const gate = new Promise<void>((resolve) => {
    releaseTransport = resolve
  })
  let transportStarted!: () => void
  const started = new Promise<void>((resolve) => {
    transportStarted = resolve
  })
  const service = new ModelDownloadService({
    modelFileService: createFiles(modelsDirectory),
    catalog: catalog(),
    transport: {
      async download() {
        transportStarted()
        await gate
        return {
          bytes: fixtureBytes,
          contentLength: fixtureBytes.byteLength,
          sha256: checksum(fixtureBytes)
        }
      }
    }
  })

  const pending = service.downloadModel('base.en')
  await started
  const partialPath = join(modelsDirectory, 'temp', 'base.en.downloading')
  // An orphaned sidecar alone would normally be swept; the active download must protect it.
  writeFileSync(`${partialPath}.resume.json`, '{}')
  await service.cleanupTempFiles()
  assert.equal(existsSync(`${partialPath}.resume.json`), true)
  // Same for a partial the sweep would otherwise judge non-resumable.
  writeFileSync(partialPath, 'in-flight bytes')
  await service.cleanupTempFiles()
  assert.equal(existsSync(partialPath), true)
  assert.equal(existsSync(`${partialPath}.resume.json`), true)

  releaseTransport()
  // The planted artifact makes the exclusive write fail; only the sweep behaviour matters here.
  await assert.rejects(pending)
})

test('production transport drains redirect and rejected-response bodies before failing safely', async () => {
  const modelsDirectory = root()
  const originalGet = https.get
  const responses: Array<
    PassThrough & { resumeCalls: number; statusCode: number; headers: { location?: string } }
  > = []
  const request = (): EventEmitter & { destroy(): void; setTimeout(): void } => {
    const value = new EventEmitter() as EventEmitter & { destroy(): void; setTimeout(): void }
    value.destroy = (): void => undefined
    value.setTimeout = (): void => undefined
    return value
  }
  const response = (
    statusCode: number,
    location?: string
  ): PassThrough & { resumeCalls: number; statusCode: number; headers: { location?: string } } => {
    const value = new PassThrough() as PassThrough & {
      resumeCalls: number
      statusCode: number
      headers: { location?: string }
    }
    value.resumeCalls = 0
    value.statusCode = statusCode
    value.headers = location ? { location } : {}
    value.resume = (): PassThrough => {
      value.resumeCalls += 1
      return value
    }
    responses.push(value)
    return value
  }
  let calls = 0
  https.get = ((_url: URL, callback: (value: PassThrough) => void) => {
    calls += 1
    callback(calls === 1 ? response(302, 'https://catalog.invalid/final') : response(500))
    return request()
  }) as typeof https.get
  try {
    const service = new ModelDownloadService({
      modelFileService: createFiles(modelsDirectory),
      catalog: catalog()
    })
    await assert.rejects(service.downloadModel('base.en'), /Model download failed/)
    assert.deepEqual(
      responses.map((item) => item.resumeCalls),
      [1, 1]
    )
  } finally {
    https.get = originalGet
  }
})
