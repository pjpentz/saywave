import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const projectRoot = resolve(import.meta.dirname, '..')
const artifactIndex = process.argv.indexOf('--artifact')
const artifactArgument = artifactIndex >= 0 ? process.argv[artifactIndex + 1] : undefined

if (
  artifactIndex !== 2 ||
  !artifactArgument ||
  artifactArgument.startsWith('--') ||
  process.argv.length !== 4
) {
  console.error(
    'Packaged native-module smoke requires exactly one --artifact <unpacked Saywave.app>.'
  )
  process.exitCode = 1
} else {
  const artifactRoot = resolve(projectRoot, artifactArgument)
  const resources = join(artifactRoot, 'Contents', 'Resources')
  const nativeModules = [
    join(
      resources,
      'app.asar.unpacked',
      'node_modules',
      'keytar',
      'build',
      'Release',
      'keytar.node'
    ),
    join(
      resources,
      'app.asar.unpacked',
      'node_modules',
      'robotjs',
      'build',
      'Release',
      'robotjs.node'
    ),
    join(resources, 'app.asar.unpacked', 'resources', 'native', 'microphone-capture.node')
  ]
  const missingModule = nativeModules.find((nativeModule) => !existsSync(nativeModule))

  if (basename(artifactRoot) !== 'Saywave.app' || !existsSync(artifactRoot) || missingModule) {
    console.error('Packaged native-module smoke requires a complete unpacked Saywave.app.')
    process.exitCode = 1
  } else {
    // The matching development Electron runtime loads exactly the native binaries copied into the
    // artifact. Node mode prevents app startup, so no Keychain, clipboard, input, or microphone
    // API runs; loading the capture module only defines its exports.
    const result = spawnSync(
      require('electron'),
      [
        '-e',
        "for (const nativeModule of process.argv.slice(1)) require(nativeModule); process.stdout.write('packaged-native-modules-loaded\\n')",
        ...nativeModules
      ],
      {
        cwd: projectRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1'
        }
      }
    )
    if (result.status !== 0 || !result.stdout.includes('packaged-native-modules-loaded')) {
      console.error('Packaged native-module smoke failed.')
      process.exitCode = 1
    }
  }
}
