import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const projectRoot = resolve(import.meta.dirname, '..')
const packageJson = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
  build: {
    files: string[]
    asarUnpack: string[]
    electronFuses: Record<string, boolean>
    extraResources: Array<{ from: string; to: string; filter?: string[] }>
    mac: { target: Array<{ target: string; arch: string[] }> }
  }
}

test('the package ships no user-managed models or test fixtures and keeps the security fuses', () => {
  assert.ok(packageJson.build.files.includes('!**/models/**'))
  assert.equal(existsSync(join(projectRoot, 'models')), false)
  assert.doesNotMatch(JSON.stringify(packageJson.build), /fixtures\/audio/)
  assert.deepEqual(packageJson.build.mac.target, [{ target: 'dmg', arch: ['arm64'] }])
  assert.deepEqual(packageJson.build.asarUnpack, [
    'resources/native/overlay-native-helpers.node',
    'resources/native/insert-target-helpers.node',
    'resources/native/microphone-capture.node'
  ])
  assert.deepEqual(packageJson.build.electronFuses, {
    runAsNode: false,
    // Electron 42 stalls before ready when this fuse is enabled in an ad-hoc signed alpha.
    // Saywave does not use cookie-backed authentication or remote renderer content.
    enableCookieEncryption: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    // The packaged renderer still loads from file:// and cannot start with this fuse disabled.
    // Navigation, sandbox, CSP, and sender-authorized IPC remain the compensating boundaries.
    grantFileProtocolExtraPrivileges: true,
    // Keep Electron's shared snapshot until a browser-specific snapshot is intentionally adopted.
    loadBrowserProcessSpecificV8Snapshot: false,
    resetAdHocDarwinSignature: true
  })
})

test('retired runtime dependencies, compilation hooks, and publish configuration stay absent', () => {
  for (const dependency of [
    'whisper-node',
    'fluent-ffmpeg',
    'ffmpeg-static',
    '@ffmpeg-installer/ffmpeg',
    'active-win',
    'node-llama-cpp'
  ]) {
    assert.equal(packageJson.dependencies[dependency], undefined, dependency)
    assert.equal(packageJson.devDependencies[dependency], undefined, dependency)
  }
  assert.doesNotMatch(packageJson.scripts.postinstall, /\bmake\b|whisper-node/)
  assert.doesNotMatch(JSON.stringify(packageJson), /"publish"\s*:/)
})

test('the bundled whisper runtime matches its manifest and needs no runtime compilation', () => {
  const whisperRoot = join(projectRoot, 'resources/whisper')
  const manifest = JSON.parse(readFileSync(join(whisperRoot, 'manifest.json'), 'utf8')) as {
    platform: string
    architecture: string
    path: string
    size: number
    sha256: string
    runtimeCompilation: boolean
    metal: { enabled: boolean }
    license: string
  }
  const binary = join(whisperRoot, manifest.path)
  const bytes = readFileSync(binary)

  assert.ok(
    packageJson.build.extraResources.some(
      (r) => r.from === 'resources/whisper' && r.to === 'whisper'
    )
  )
  assert.equal(manifest.platform, 'darwin')
  assert.equal(manifest.architecture, 'arm64')
  assert.equal(statSync(binary).mode & 0o111, 0o111, 'the runtime must be executable')
  // Mach-O 64-bit magic and the arm64 CPU type: a wrong-architecture or non-native file fails here.
  assert.equal(bytes.readUInt32BE(0), 0xcffaedfe)
  assert.equal(bytes.readUInt32BE(4), 0x0c000001)
  assert.equal(bytes.length, manifest.size)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256)
  assert.equal(manifest.runtimeCompilation, false)
  assert.equal(manifest.metal.enabled, false)
  const linkedFrameworks = spawnSync('otool', ['-L', binary], { encoding: 'utf8' })
  assert.equal(linkedFrameworks.status, 0)
  assert.doesNotMatch(linkedFrameworks.stdout, /\/Metal(?:Kit)?\.framework\//)
  assert.equal(existsSync(join(whisperRoot, 'default.metallib')), false)
  assert.equal(existsSync(join(whisperRoot, 'ggml-metal.metal')), false)
  assert.equal(existsSync(join(whisperRoot, manifest.license)), true)
})

test('packaged-check orchestrator requires one explicit artifact', () => {
  const orchestrator = join(projectRoot, 'scripts/run-packaged-checks.mjs')
  const missingArtifact = spawnSync(process.execPath, [orchestrator], { encoding: 'utf8' })
  assert.equal(missingArtifact.status, 1)
  assert.match(missingArtifact.stderr, /require exactly one --artifact <unpacked Saywave\.app>/)
  const missingValue = spawnSync(process.execPath, [orchestrator, '--artifact'], {
    encoding: 'utf8'
  })
  assert.equal(missingValue.status, 1)
  assert.match(missingValue.stderr, /require exactly one --artifact/)
  const wrongName = spawnSync(
    process.execPath,
    [orchestrator, '--artifact', 'dist/mac-arm64/Other.app'],
    { encoding: 'utf8' }
  )
  assert.equal(wrongName.status, 1)
  assert.match(wrongName.stderr, /must be named Saywave\.app/)
})

test('packaged readiness failures expose only allowlisted invariant IDs', async () => {
  const { PACKAGED_SMOKE_READINESS_INVARIANTS, readinessInvariantFailures } = await import(
    '../scripts/packaged-smoke-readiness.mjs'
  )
  const failures = readinessInvariantFailures({
    evidence: {
      mainInitialized: false,
      trayIconNonEmpty: true,
      settingsRouteLoaded: false,
      modelsDirectory: '/untrusted-path'
    },
    expectedModelsDirectory: '/expected-profile/models',
    runtimeCompilationMentioned: true
  })
  assert.deepEqual(failures, [
    'main-initialized',
    'settings-route',
    'model-path',
    'no-runtime-compilation'
  ])
  assert.ok(failures.every((id) => PACKAGED_SMOKE_READINESS_INVARIANTS.includes(id)))
})

test('restart clears only stale packaged smoke markers before requiring fresh evidence', async () => {
  const { clearPackagedSmokeMarkers } = await import('../scripts/packaged-smoke-readiness.mjs')
  const profile = mkdtempSync(join(tmpdir(), 'saywave-packaged-smoke-marker-test-'))
  const readiness = join(profile, 'packaged-smoke-readiness.json')
  const lifecycle = join(profile, 'packaged-smoke-lifecycle.json')
  const preservedSettings = join(profile, 'config.json')
  try {
    mkdirSync(profile, { recursive: true })
    writeFileSync(readiness, '{"mainInitialized":true}')
    writeFileSync(lifecycle, '{"stage":"startup-ready"}')
    writeFileSync(preservedSettings, '{"theme":"system"}')
    clearPackagedSmokeMarkers(profile)
    assert.equal(existsSync(readiness), false)
    assert.equal(existsSync(lifecycle), false)
    assert.equal(existsSync(preservedSettings), true)
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})
