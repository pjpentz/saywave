import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import test from 'node:test'

const harness = await import('../scripts/run-real-whisper-acceptance.mjs')

test('real whisper acceptance requires exactly one explicit opt-in gate and artifact argument', () => {
  assert.deepEqual(
    harness.parseRealWhisperArguments([
      harness.REAL_WHISPER_OPT_IN_ARGUMENT,
      '--artifact',
      '/tmp/Saywave.app'
    ]),
    { artifact: '/tmp/Saywave.app' }
  )
  for (const argv of [
    [],
    ['--artifact', '/tmp/Saywave.app'],
    [harness.REAL_WHISPER_OPT_IN_ARGUMENT],
    [harness.REAL_WHISPER_OPT_IN_ARGUMENT, '--artifact', '/tmp/Saywave.app', '--extra']
  ]) {
    assert.throws(() => harness.parseRealWhisperArguments(argv), /requires/)
  }
})

test('artifact and disposable path checks reject broader targets', () => {
  assert.equal(
    harness.resolveUnpackedArtifact('/project', 'out/Saywave.app'),
    '/project/out/Saywave.app'
  )
  assert.throws(() => harness.resolveUnpackedArtifact('/project', 'out/Other.app'), /Saywave/)
  assert.throws(() => harness.resolveUnpackedArtifact('/project', 'out/Saywave.dmg'), /unpacked/)
  assert.doesNotThrow(() =>
    harness.assertContainedPath(
      '/tmp/saywave-real-whisper-1',
      '/tmp/saywave-real-whisper-1/profile/models'
    )
  )
  assert.throws(
    () => harness.assertContainedPath('/tmp/saywave-real-whisper-1', '/tmp/outside-models'),
    /disposable/
  )
  assert.equal(
    harness.resolvePackagedWhisperRuntime('/tmp/Saywave.app'),
    '/tmp/Saywave.app/Contents/Resources/whisper/darwin-arm64/whisper-cli'
  )
})

test('failure evidence exposes only allowlisted stages, reasons, and sanitized fields', () => {
  const result = harness.createFailureResult({
    artifactPath: '/private/tmp/Saywave.app',
    failedStage: 'download',
    failureReason: 'timeout',
    runtimeFailureDetail: 'model-load',
    cleanupSucceeded: true,
    startedAt: performance.now()
  })
  assert.deepEqual(Object.keys(result).sort(), [
    'artifact',
    'cleanupSucceeded',
    'failedStage',
    'failureReason',
    'profile',
    'runtimeFailureDetail',
    'success',
    'suite',
    'totalMilliseconds'
  ])
  assert.equal(result.failedStage, 'download')
  assert.equal(result.failureReason, 'timeout')
  assert.equal(result.runtimeFailureDetail, 'model-load')
  assert.equal(result.artifact, 'Saywave.app')
  assert.equal(harness.sanitizeFailedStage('private transcript failure'), 'artifact-check')
  assert.equal(
    harness.createFailureResult({
      artifactPath: '/private/tmp/Saywave.app',
      failedStage: 'download',
      failureReason: 'private transcript failure',
      runtimeFailureDetail: '/private/models/model.bin transcript: secret',
      cleanupSucceeded: true,
      startedAt: performance.now()
    }).failureReason,
    'unknown'
  )
  assert.equal(
    harness.createFailureResult({
      artifactPath: '/private/tmp/Saywave.app',
      failedStage: 'download',
      failureReason: 'timeout',
      runtimeFailureDetail: 'private transcript failure',
      cleanupSucceeded: true,
      startedAt: performance.now()
    }).runtimeFailureDetail,
    'unknown'
  )
})

test('failure reason classification has a closed set of sanitized provider outcomes', () => {
  const cases = [
    ['The selected local model is not available.', 'model-unavailable'],
    ['The recording file could not be accessed.', 'audio-unavailable'],
    ['The local transcription runtime is missing or is not executable.', 'runtime-missing'],
    [
      'The bundled local transcription runtime is incompatible with this Mac.',
      'runtime-incompatible'
    ],
    ['Local transcription could not be started.', 'process-start'],
    ['Local transcription failed to complete.', 'process-exit'],
    ['Local transcription produced no speech.', 'empty-output'],
    ['Local transcription timed out.', 'timeout'],
    ['Local transcription was cancelled.', 'cancelled'],
    ['Local Whisper did not produce the expected fixture keywords.', 'keyword-mismatch'],
    ['The installed local model was not discovered after restart.', 'restart-model-missing']
  ]
  for (const [message, failureReason] of cases) {
    assert.equal(harness.classifyFailureReason(new Error(message)), failureReason)
  }
  assert.equal(
    harness.classifyFailureReason(new Error('/private/models/model.bin transcript: secret')),
    'unknown'
  )
  assert.equal(harness.classifyFailureReason('Local transcription timed out.'), 'unknown')
})

test('runtime stderr observation is bounded and exposes only an allowlisted detail', () => {
  const cases = [
    ['whisper_model_load: failed to load model from /private/model.bin', 'model-load'],
    ['failed to open audio file /private/known.wav', 'audio-load'],
    ['error: unknown argument --invalid', 'invalid-arguments'],
    ['bad CPU type in executable', 'architecture'],
    ['process terminated with SIGKILL', 'killed']
  ]
  for (const [stderr, detail] of cases) {
    assert.equal(harness.classifyRuntimeFailureDetail(stderr), detail)
  }
  assert.equal(
    harness.classifyRuntimeFailureDetail('unrelated detail /private/model.bin transcript: secret'),
    'unknown'
  )

  const observer = harness.createRuntimeFailureObserver()
  const stderr = new PassThrough()
  observer.observe(stderr)
  stderr.end(`failed to load model ${'x'.repeat(32 * 1024)}`)
  assert.equal(observer.classify(), 'model-load')
  assert.equal(observer.observedByteLength(), 16 * 1024)
})

test('pinned model artifact validation requires both exact size and SHA-256', () => {
  const expectedArtifact = {
    expectedSize: 147964211,
    sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002'
  }
  assert.equal(
    harness.matchesPinnedModelArtifact(
      {
        size: 147964211,
        sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002'
      },
      expectedArtifact
    ),
    true
  )
  assert.equal(
    harness.matchesPinnedModelArtifact(
      {
        size: 147964210,
        sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002'
      },
      expectedArtifact
    ),
    false
  )
  assert.equal(
    harness.matchesPinnedModelArtifact(
      { size: 147964211, sha256: 'untrusted-value' },
      expectedArtifact
    ),
    false
  )
})

test('stable fixture acceptance words come from the manifest text without requiring the synthetic brand', () => {
  const expectedWords = harness.deriveStableFixtureWords(
    'Saywave fixture audio confirms the recording boundary.'
  )
  assert.deepEqual(expectedWords, ['fixture', 'audio', 'confirms', 'recording', 'boundary'])
  assert.equal(
    harness.matchesStableFixtureWords(
      'AI right fixture audio confirms the recording boundary',
      expectedWords
    ),
    true
  )
  assert.equal(
    harness.matchesStableFixtureWords('fixture audio confirms recording', expectedWords),
    false
  )
  assert.equal(harness.matchesStableFixtureWords('unrelated non-empty text', expectedWords), false)
  assert.equal(harness.matchesStableFixtureWords('', expectedWords), false)
})

test('restart transcription uses fresh model and provider objects while requiring rediscovery', async () => {
  let modelFileServices = 0
  let providers = 0
  const stages: string[] = []
  const result = await harness.transcribeAcrossRestart({
    createModelFiles: () => {
      modelFileServices += 1
      return { modelExists: async () => true }
    },
    createProvider: () => {
      providers += 1
      return { transcribe: async () => 'Saywave recording boundary' }
    },
    audioFilePath: '/temporary/known.wav',
    onStage: (stage: string) => stages.push(stage)
  })
  assert.equal(modelFileServices, 2)
  assert.equal(providers, 2)
  assert.equal(result.initialTranscript, 'Saywave recording boundary')
  assert.equal(result.restartedTranscript, 'Saywave recording boundary')
  assert.deepEqual(stages, [
    'initial-transcription',
    'restart-discovery',
    'restarted-transcription'
  ])
})
