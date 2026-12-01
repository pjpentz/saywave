import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const profileRoot = mkdtempSync(join(tmpdir(), 'saywave-critical-coverage-'))
const profileDir = join(profileRoot, 'profile')
const tempDir = join(profileRoot, 'tmp')
mkdirSync(profileDir, { recursive: true })
mkdirSync(tempDir, { recursive: true })

const include = [
  'src/main/services/ModelFileService.ts',
  'src/main/services/ModelDownloadService.ts',
  'src/main/services/SecureStorageService.ts',
  'src/main/features/transcription/TranscriptionProviderManager.ts',
  'src/main/features/transcription/TranscriptionSessionService.ts'
]
const tests = [
  'tests/modelFileService.test.mts',
  'tests/modelDownloadService.test.mts',
  'tests/secureStorageService.test.mts',
  'tests/transcriptionProviderManager.test.mts',
  'tests/transcriptionSessionService.test.mts'
]

try {
  const result = spawnSync(
    process.execPath,
    [
      '--disable-warning=ExperimentalWarning',
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      '--experimental-transform-types',
      '--experimental-loader',
      './scripts/ts-extension-loader.mjs',
      '--experimental-test-coverage',
      '--test-coverage-lines=75',
      '--test-coverage-branches=75',
      '--test-coverage-functions=80',
      ...include.map((file) => `--test-coverage-include=${file}`),
      '--test',
      ...tests
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        TZ: 'UTC',
        SAYWAVE_TEST_PROFILE_DIR: profileDir,
        SAYWAVE_TEST_TEMP_DIR: tempDir
      }
    }
  )
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  rmSync(profileRoot, { recursive: true, force: true })
}
