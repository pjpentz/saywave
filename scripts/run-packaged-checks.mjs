import { spawnSync } from 'node:child_process'
import { basename, resolve } from 'node:path'

const projectRoot = resolve(import.meta.dirname, '..')
const artifactIndexes = process.argv
  .map((argument, index) => (argument === '--artifact' ? index : -1))
  .filter((index) => index >= 0)
const artifactIndex = artifactIndexes[0]
const artifact = artifactIndex === undefined ? undefined : process.argv[artifactIndex + 1]
const artifactPath = artifact ? resolve(projectRoot, artifact) : undefined
const expectedArgumentCount = artifactIndex === undefined ? 0 : 2

if (
  artifactIndexes.length !== 1 ||
  !artifact ||
  artifact.startsWith('--') ||
  process.argv.slice(2).length !== expectedArgumentCount
) {
  console.error('Packaged checks require exactly one --artifact <unpacked Saywave.app>.')
  process.exitCode = 1
} else if (!artifactPath || basename(artifactPath) !== 'Saywave.app') {
  console.error('The unpacked packaged artifact must be named Saywave.app.')
  process.exitCode = 1
} else {
  const checks = [
    'inspect-packaged-artifact.mjs',
    'packaged-native-module-smoke.mjs',
    'packaged-startup-smoke.mjs'
  ]
  for (const check of checks) {
    const result = spawnSync(
      process.execPath,
      [resolve(import.meta.dirname, check), '--artifact', artifactPath],
      {
        cwd: projectRoot,
        env: process.env,
        stdio: 'inherit'
      }
    )
    if (result.error) throw result.error
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1
      break
    }
  }
}
