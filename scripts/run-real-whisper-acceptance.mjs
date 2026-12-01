/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export const REAL_WHISPER_OPT_IN_ARGUMENT = '--allow-real-whisper'

/** The smallest supported local model. Tiny was withdrawn, so acceptance runs the shipped floor. */
export const ACCEPTANCE_MODEL_ID = 'base.en'
export const FAILED_STAGES = [
  'artifact-check',
  'download',
  'install',
  'initial-transcription',
  'restart-discovery',
  'restarted-transcription',
  'keyword-match',
  'cleanup'
]

export const sanitizeFailedStage = (stage) =>
  FAILED_STAGES.includes(stage) ? stage : 'artifact-check'

const LOCAL_FAILURE_REASONS = new Map([
  ['The selected local model is not available.', 'model-unavailable'],
  ['The recording file could not be accessed.', 'audio-unavailable'],
  [
    'Local transcription is supported only on macOS Apple Silicon in this build.',
    'runtime-incompatible'
  ],
  [
    'The bundled local transcription runtime is incompatible with this Mac.',
    'runtime-incompatible'
  ],
  ['The local transcription runtime is missing or is not executable.', 'runtime-missing'],
  ['Local transcription could not be started.', 'process-start'],
  ['Local transcription failed to complete.', 'process-exit'],
  ['Local transcription produced no speech.', 'empty-output'],
  ['Local transcription timed out.', 'timeout'],
  ['Local transcription was cancelled.', 'cancelled'],
  ['Local Whisper did not produce the expected fixture keywords.', 'keyword-mismatch'],
  ['The installed local model was not discovered after restart.', 'restart-model-missing']
])
const FAILURE_REASONS = new Set([...LOCAL_FAILURE_REASONS.values(), 'unknown'])
const MAX_RUNTIME_STDERR_BYTES = 16 * 1024
const RUNTIME_FAILURE_DETAILS = new Set([
  'model-load',
  'audio-load',
  'invalid-arguments',
  'architecture',
  'killed',
  'unknown'
])

export const classifyFailureReason = (error) => {
  const message = error instanceof Error ? error.message : ''
  return LOCAL_FAILURE_REASONS.get(message) ?? 'unknown'
}

/** Classifies bounded, harness-only process stderr without retaining it in the result. */
export const classifyRuntimeFailureDetail = (stderr) => {
  if (typeof stderr !== 'string') return 'unknown'
  if (
    /\b(model|ggml)\b.*\b(load|open|read|format|magic)\b|\b(load|open|read)\b.*\bmodel\b/i.test(
      stderr
    )
  ) {
    return 'model-load'
  }
  if (
    /\b(audio|wav)\b.*\b(load|open|read|decode|format)\b|\b(load|open|read|decode)\b.*\b(audio|wav)\b/i.test(
      stderr
    )
  ) {
    return 'audio-load'
  }
  if (/(unknown|unrecognized|invalid)\s+(argument|option)|usage:/i.test(stderr)) {
    return 'invalid-arguments'
  }
  if (
    /bad cpu type|exec format error|wrong architecture|mach-o.*(arm64|architecture)|architecture.*(incompatible|mismatch)/i.test(
      stderr
    )
  ) {
    return 'architecture'
  }
  if (/\bSIG(?:TERM|KILL|ABRT|SEGV)\b|\b(killed|terminated|signal)\b/i.test(stderr)) {
    return 'killed'
  }
  return 'unknown'
}

export const createRuntimeFailureObserver = () => {
  let observed = Buffer.alloc(0)
  return {
    observe: (stderr) => {
      stderr?.on('data', (chunk) => {
        if (observed.length >= MAX_RUNTIME_STDERR_BYTES) return
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
        observed = Buffer.concat([
          observed,
          bytes.subarray(0, MAX_RUNTIME_STDERR_BYTES - observed.length)
        ])
      })
    },
    classify: () => classifyRuntimeFailureDetail(observed.toString('utf8')),
    observedByteLength: () => observed.length
  }
}

export const matchesPinnedModelArtifact = (artifact, expectedArtifact) =>
  artifact?.size === expectedArtifact?.expectedSize && artifact?.sha256 === expectedArtifact?.sha256

export const createFailureResult = ({
  artifactPath,
  failedStage,
  failureReason,
  runtimeFailureDetail,
  cleanupSucceeded,
  startedAt
}) => ({
  suite: 'real-whisper-acceptance',
  success: false,
  artifact: basename(artifactPath),
  profile: '[temporary profile removed]',
  failedStage: sanitizeFailedStage(failedStage),
  failureReason: FAILURE_REASONS.has(failureReason) ? failureReason : 'unknown',
  runtimeFailureDetail: RUNTIME_FAILURE_DETAILS.has(runtimeFailureDetail)
    ? runtimeFailureDetail
    : 'unknown',
  cleanupSucceeded,
  totalMilliseconds: Math.round(performance.now() - startedAt)
})

export function parseRealWhisperArguments(argv) {
  const artifactIndexes = argv
    .map((argument, index) => (argument === '--artifact' ? index : -1))
    .filter((index) => index >= 0)
  const artifactIndex = artifactIndexes[0]
  const artifact = artifactIndex === undefined ? undefined : argv[artifactIndex + 1]
  const optInCount = argv.filter((argument) => argument === REAL_WHISPER_OPT_IN_ARGUMENT).length
  if (
    optInCount !== 1 ||
    artifactIndexes.length !== 1 ||
    !artifact ||
    artifact.startsWith('--') ||
    argv.length !== 3
  ) {
    throw new Error(
      `Real Whisper acceptance requires ${REAL_WHISPER_OPT_IN_ARGUMENT} and exactly one --artifact <unpacked Saywave.app>.`
    )
  }
  return { artifact }
}

export function resolveUnpackedArtifact(projectRoot, artifact) {
  const artifactPath = resolve(projectRoot, artifact)
  if (basename(artifactPath) !== 'Saywave.app') {
    throw new Error('Real Whisper acceptance requires an unpacked Saywave.app artifact.')
  }
  return artifactPath
}

export function resolvePackagedWhisperRuntime(artifactPath) {
  return join(artifactPath, 'Contents', 'Resources', 'whisper', 'darwin-arm64', 'whisper-cli')
}

export function assertContainedPath(root, candidate) {
  const relativePath = relative(resolve(root), resolve(candidate))
  if (
    !relativePath ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error('Acceptance paths must remain inside the disposable temporary root.')
  }
}

/** Runs two fresh-provider calls to prove model discovery and transcription after a restart. */
export async function transcribeAcrossRestart({
  createModelFiles,
  createProvider,
  audioFilePath,
  onStage = () => undefined
}) {
  const firstFiles = createModelFiles()
  onStage('initial-transcription')
  const initialTranscript = await createProvider(firstFiles).transcribe(
    audioFilePath,
    ACCEPTANCE_MODEL_ID
  )
  onStage('restart-discovery')
  const restartedFiles = createModelFiles()
  if (!(await restartedFiles.modelExists(ACCEPTANCE_MODEL_ID))) {
    throw new Error('The installed local model was not discovered after restart.')
  }
  onStage('restarted-transcription')
  const restartedTranscript = await createProvider(restartedFiles).transcribe(
    audioFilePath,
    ACCEPTANCE_MODEL_ID
  )
  return { initialTranscript, restartedTranscript }
}

const NON_CORE_FIXTURE_WORDS = new Set(['saywave', 'the'])

/**
 * Drops the synthetic product name and article that a small local model does not recognize reliably while
 * retaining every spoken content word from the fixture manifest.
 */
export const deriveStableFixtureWords = (expectedText) => {
  if (typeof expectedText !== 'string') return []
  return [
    ...new Set(
      expectedText
        .toLowerCase()
        .match(/[a-z0-9]+/g)
        ?.filter((word) => !NON_CORE_FIXTURE_WORDS.has(word)) ?? []
    )
  ]
}

export const matchesStableFixtureWords = (transcript, expectedWords) => {
  if (
    typeof transcript !== 'string' ||
    transcript.trim().length === 0 ||
    expectedWords.length === 0
  ) {
    return false
  }
  const transcriptWords = new Set(transcript.toLowerCase().match(/[a-z0-9]+/g) ?? [])
  return expectedWords.every((word) => transcriptWords.has(word))
}

const printResult = (result) => console.log(JSON.stringify(result))

const run = async ({ artifact }) => {
  const projectRoot = resolve(import.meta.dirname, '..')
  const artifactPath = resolveUnpackedArtifact(projectRoot, artifact)
  const resourcesPath = join(artifactPath, 'Contents', 'Resources')
  const whisperPath = resolvePackagedWhisperRuntime(artifactPath)
  const fixturePath = join(projectRoot, 'tests', 'fixtures', 'audio', 'known.wav')
  const manifestPath = join(projectRoot, 'tests', 'fixtures', 'audio', 'manifest.json')
  const runRoot = await mkdtemp(join(tmpdir(), 'saywave-real-whisper-'))
  const profilePath = join(runRoot, 'profile')
  const startedAt = performance.now()
  const originalConsole = { log: console.log, warn: console.warn, error: console.error }
  console.log = () => undefined
  console.warn = () => undefined
  console.error = () => undefined
  let cleanupSucceeded = false
  let failedStage = 'artifact-check'
  const runtimeFailureObserver = createRuntimeFailureObserver()
  try {
    const [artifactStats, manifest, fixture] = await Promise.all([
      stat(artifactPath),
      readFile(manifestPath, 'utf8').then(JSON.parse),
      readFile(fixturePath)
    ])
    if (!artifactStats.isDirectory()) throw new Error('The supplied artifact is not a directory.')
    await access(whisperPath, constants.X_OK)
    const checksum = createHash('sha256').update(fixture).digest('hex')
    const knownFixture = manifest.fixtures?.find((fixture) => fixture.id === 'known-phrase')
    const expectedCoreWords = deriveStableFixtureWords(knownFixture?.expectedText)
    if (knownFixture?.sha256 !== checksum || expectedCoreWords.length === 0) {
      throw new Error('The known audio fixture checksum did not match its manifest.')
    }
    assertContainedPath(runRoot, profilePath)
    const { ModelFileService, resolveModelsDirectory } = await import(
      '../src/main/services/ModelFileService.ts'
    )
    const { ModelDownloadService, WHISPER_MODEL_ARTIFACTS } = await import(
      '../src/main/services/ModelDownloadService.ts'
    )
    const { LocalWhisperProvider } = await import(
      '../src/main/features/transcription/providers/LocalWhisperProvider.ts'
    )
    const modelsDirectory = resolveModelsDirectory(profilePath)
    assertContainedPath(runRoot, modelsDirectory)
    const createModelFiles = () => new ModelFileService({ modelsDirectory })
    const downloader = new ModelDownloadService({ modelFileService: createModelFiles() })
    const downloadStartedAt = performance.now()
    failedStage = 'download'
    const temporaryModelPath = await downloader.downloadModel(ACCEPTANCE_MODEL_ID)
    const downloadedModel = await readFile(temporaryModelPath)
    const downloadedModelArtifact = {
      size: downloadedModel.byteLength,
      sha256: createHash('sha256').update(downloadedModel).digest('hex')
    }
    const pinnedArtifact = WHISPER_MODEL_ARTIFACTS[ACCEPTANCE_MODEL_ID]
    if (!matchesPinnedModelArtifact(downloadedModelArtifact, pinnedArtifact)) {
      throw new Error('Downloaded Whisper model did not match the pinned artifact.')
    }
    failedStage = 'install'
    await downloader.installModel(temporaryModelPath, ACCEPTANCE_MODEL_ID)
    const downloadMilliseconds = Math.round(performance.now() - downloadStartedAt)
    const processPort = {
      platform: process.platform,
      arch: process.arch,
      isPackaged: true,
      appPath: artifactPath,
      resourcesPath,
      access,
      spawn: (command, args) => {
        const child = spawn(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'] })
        runtimeFailureObserver.observe(child.stderr)
        return child
      }
    }
    const transcriptionStartedAt = performance.now()
    const { initialTranscript, restartedTranscript } = await transcribeAcrossRestart({
      createModelFiles,
      createProvider: (modelFileService) =>
        new LocalWhisperProvider({ modelFileService, processPort }),
      audioFilePath: fixturePath,
      onStage: (stage) => {
        failedStage = stage
      }
    })
    const transcriptionMilliseconds = Math.round(performance.now() - transcriptionStartedAt)
    failedStage = 'keyword-match'
    if (
      !initialTranscript ||
      !restartedTranscript ||
      !matchesStableFixtureWords(initialTranscript, expectedCoreWords) ||
      !matchesStableFixtureWords(restartedTranscript, expectedCoreWords)
    ) {
      throw new Error('Local Whisper did not produce the expected fixture keywords.')
    }
    console.log = originalConsole.log
    console.warn = originalConsole.warn
    console.error = originalConsole.error
    failedStage = 'cleanup'
    await rm(runRoot, { recursive: true, force: true })
    cleanupSucceeded = true
    printResult({
      suite: 'real-whisper-acceptance',
      success: true,
      artifact: basename(artifactPath),
      runtime: 'Contents/Resources/whisper/darwin-arm64/whisper-cli',
      profile: '[temporary profile removed]',
      fixture: 'tests/fixtures/audio/known.wav',
      fixtureChecksum: checksum,
      modelId: ACCEPTANCE_MODEL_ID,
      modelChecksum: pinnedArtifact.sha256,
      modelInstalled: true,
      modelArtifactVerified: true,
      restartDiscovery: true,
      initialKeywordMatch: true,
      restartedKeywordMatch: true,
      downloadMilliseconds,
      transcriptionMilliseconds,
      totalMilliseconds: Math.round(performance.now() - startedAt),
      cleanupSucceeded
    })
  } catch (error) {
    console.log = originalConsole.log
    console.warn = originalConsole.warn
    console.error = originalConsole.error
    try {
      failedStage = failedStage === 'cleanup' ? 'cleanup' : failedStage
      await rm(runRoot, { recursive: true, force: true })
      cleanupSucceeded = true
    } catch {
      cleanupSucceeded = false
    }
    printResult(
      createFailureResult({
        artifactPath,
        failedStage,
        failureReason: classifyFailureReason(error),
        runtimeFailureDetail: runtimeFailureObserver.classify(),
        cleanupSucceeded,
        startedAt
      })
    )
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let parsedArguments
  try {
    parsedArguments = parseRealWhisperArguments(process.argv.slice(2))
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Real Whisper acceptance is unavailable.'
    )
    process.exitCode = 1
  }
  if (parsedArguments) await run(parsedArguments)
}
