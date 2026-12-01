/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const projectRoot = resolve(import.meta.dirname, '..')
const argumentValue = (name) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const artifactArgument = argumentValue('--artifact') ?? process.env.SAYWAVE_PACKAGED_ARTIFACT
const artifactRoot = artifactArgument ? resolve(projectRoot, artifactArgument) : undefined
const failures = []
const checks = []
const assertInvariant = (condition, id, detail) => {
  if (condition) checks.push({ id, status: 'passed', detail })
  else failures.push({ id, status: 'failed', detail })
}
const machOArm64 = (file) => {
  const result = spawnSync('lipo', ['-archs', file], { encoding: 'utf8' })
  return result.status === 0 && result.stdout.trim().split(/\s+/).includes('arm64')
}
const hasNoMetalDependency = (file) => {
  const result = spawnSync('otool', ['-L', file], { encoding: 'utf8' })
  return result.status === 0 && !/\/Metal(?:Kit)?\.framework\//.test(result.stdout)
}
const hasLoadableNativeLinkage = (file) => {
  const result = spawnSync('otool', ['-L', file], { encoding: 'utf8' })
  return result.status === 0 && !/not found/.test(result.stdout)
}
const readElectronFuses = (app) =>
  spawnSync(
    process.execPath,
    [join(dirname(require.resolve('@electron/fuses')), 'bin.js'), 'read', '--app', app],
    {
      encoding: 'utf8'
    }
  )
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')

assertInvariant(Boolean(artifactRoot), 'artifact-required', 'An unpacked .app must be supplied.')
assertInvariant(
  Boolean(artifactRoot && basename(artifactRoot) === 'Saywave.app'),
  'artifact-name',
  'The unpacked artifact must be named Saywave.app.'
)
assertInvariant(
  Boolean(artifactRoot && existsSync(artifactRoot)),
  'artifact-present',
  artifactRoot ?? 'No artifact path was supplied.'
)

if (artifactRoot && existsSync(artifactRoot)) {
  const executableName = artifactRoot.endsWith('.app') ? basename(artifactRoot, '.app') : 'Saywave'
  const resources = artifactRoot.endsWith('.app')
    ? join(artifactRoot, 'Contents', 'Resources')
    : join(artifactRoot, 'resources')
  const executable = artifactRoot.endsWith('.app')
    ? join(artifactRoot, 'Contents', 'MacOS', executableName)
    : join(artifactRoot, executableName)
  const appAsar = join(resources, 'app.asar')
  const tray = join(resources, 'menu-bar-icon.png')
  const whisper = join(resources, 'whisper', 'darwin-arm64', 'whisper-cli')
  const helper = join(
    resources,
    'app.asar.unpacked',
    'resources',
    'native',
    'overlay-native-helpers.node'
  )
  const insertTargetHelper = join(
    resources,
    'app.asar.unpacked',
    'resources',
    'native',
    'insert-target-helpers.node'
  )
  const captureHelper = join(
    resources,
    'app.asar.unpacked',
    'resources',
    'native',
    'microphone-capture.node'
  )
  const keytar = join(
    resources,
    'app.asar.unpacked',
    'node_modules',
    'keytar',
    'build',
    'Release',
    'keytar.node'
  )
  const robotjs = join(
    resources,
    'app.asar.unpacked',
    'node_modules',
    'robotjs',
    'build',
    'Release',
    'robotjs.node'
  )

  assertInvariant(existsSync(executable), 'app-executable', executable)
  assertInvariant(
    existsSync(executable) && machOArm64(executable),
    'app-executable-arm64',
    executable
  )
  assertInvariant(existsSync(appAsar) && statSync(appAsar).size > 0, 'app-asar', appAsar)
  assertInvariant(existsSync(tray) && statSync(tray).size > 0, 'tray-resource', tray)
  assertInvariant(existsSync(whisper), 'whisper-resource', whisper)
  assertInvariant(
    existsSync(whisper) && (statSync(whisper).mode & 0o111) !== 0,
    'whisper-executable',
    whisper
  )
  assertInvariant(existsSync(whisper) && machOArm64(whisper), 'whisper-arm64', whisper)
  assertInvariant(
    existsSync(whisper) &&
      sha256(whisper) === '24ee060543fde6616af5e18b5f2ca0f2104bc84c7a95c4bbb5b66521e508b891',
    'whisper-checksum',
    whisper
  )
  assertInvariant(
    existsSync(whisper) && hasNoMetalDependency(whisper),
    'whisper-no-metal-runtime',
    whisper
  )
  assertInvariant(
    !existsSync(join(resources, 'default.metallib')) &&
      !existsSync(join(resources, 'ggml-metal.metal')),
    'no-metal-shader-artifacts',
    resources
  )
  assertInvariant(existsSync(helper), 'native-helper-unpacked', helper)
  assertInvariant(existsSync(helper) && machOArm64(helper), 'native-helper-loadable-arm64', helper)
  assertInvariant(
    existsSync(insertTargetHelper),
    'native-insert-target-unpacked',
    insertTargetHelper
  )
  assertInvariant(
    existsSync(insertTargetHelper) && machOArm64(insertTargetHelper),
    'native-insert-target-loadable-arm64',
    insertTargetHelper
  )
  assertInvariant(existsSync(captureHelper), 'native-capture-unpacked', captureHelper)
  assertInvariant(
    existsSync(captureHelper) && machOArm64(captureHelper),
    'native-capture-loadable-arm64',
    captureHelper
  )
  for (const [name, nativeModule] of [
    ['keytar', keytar],
    ['robotjs', robotjs]
  ]) {
    assertInvariant(existsSync(nativeModule), `native-${name}-present`, nativeModule)
    assertInvariant(
      existsSync(nativeModule) && machOArm64(nativeModule),
      `native-${name}-arm64`,
      nativeModule
    )
    assertInvariant(
      existsSync(nativeModule) && hasLoadableNativeLinkage(nativeModule),
      `native-${name}-linkage-loadable`,
      nativeModule
    )
  }

  const fuses = readElectronFuses(artifactRoot)
  const fuseOutput = `${fuses.stdout}\n${fuses.stderr}`
  assertInvariant(fuses.status === 0, 'packaged-electron-fuses-readable', 'electron-fuses read')
  for (const [name, state] of [
    ['RunAsNode', 'Disabled'],
    ['EnableCookieEncryption', 'Disabled'],
    ['EnableNodeOptionsEnvironmentVariable', 'Disabled'],
    ['EnableNodeCliInspectArguments', 'Disabled'],
    ['EnableEmbeddedAsarIntegrityValidation', 'Enabled'],
    ['OnlyLoadAppFromAsar', 'Enabled'],
    ['LoadBrowserProcessSpecificV8Snapshot', 'Disabled'],
    ['GrantFileProtocolExtraPrivileges', 'Enabled']
  ]) {
    assertInvariant(
      new RegExp(`${name} is ${state}`).test(fuseOutput),
      `packaged-electron-fuse-${name}`,
      `${name} ${state}`
    )
  }

  if (existsSync(appAsar)) {
    // The default list API returns slash-prefixed paths. Its CLI-oriented `isPack` mode prefixes
    // entries with text such as `pack   :`, which would make exact path assertions unreliable.
    const entries = asar.listPackage(appAsar).map((entry) => entry.replace(/^\/+/, ''))
    const hasNodeModulePackage = (packagePath) => {
      const nodeModulePath = `node_modules/${packagePath}`
      return entries.some(
        (entry) => entry.startsWith(nodeModulePath) || entry.includes(`/${nodeModulePath}`)
      )
    }
    const packageNameFromPath = (packagePath) => {
      const segments = packagePath.split('/')
      const nodeModulesIndex = segments.lastIndexOf('node_modules')
      const nameStart = nodeModulesIndex >= 0 ? nodeModulesIndex + 1 : 0
      return segments[nameStart].startsWith('@')
        ? segments.slice(nameStart, nameStart + 2).join('/')
        : segments[nameStart]
    }
    const packageIdentity = (packagePath, packageName, version) =>
      `${packagePath}\t${packageName}@${version}`
    const appAsarPackageInstances = new Set(
      entries
        .filter((entry) => entry.startsWith('node_modules/') && entry.endsWith('/package.json'))
        .map((entry) => {
          const packagePath = entry.slice('node_modules/'.length, -'/package.json'.length)
          const packageMetadata = JSON.parse(asar.extractFile(appAsar, entry).toString('utf8'))
          return packageIdentity(packagePath, packageMetadata.name, packageMetadata.version)
        })
    )
    const notices = readFileSync(
      join(projectRoot, 'resources', 'licenses', 'THIRD-PARTY-NOTICES.txt'),
      'utf8'
    )
    const noticeInventory = notices.match(
      /PACKAGE INVENTORY\n-----------------\n([\s\S]*?)\n\nVERBATIM LICENSE MATERIAL/
    )
    const noticeAppAsarPackageInstances = new Set(
      (noticeInventory?.[1].split('\n') ?? []).flatMap((entry) => {
        const match = entry.match(/^(.+)@([^@]+) \| [^|]+ \| (.+)$/)
        if (!match || !match[3].split(' + ').includes('app.asar')) return []
        return [packageIdentity(match[1], packageNameFromPath(match[1]), match[2])]
      })
    )
    assertInvariant(
      JSON.stringify([...appAsarPackageInstances].sort()) ===
        JSON.stringify([...noticeAppAsarPackageInstances].sort()),
      'packaged-license-inventory-parity',
      'app.asar package.json name/version/path instances match app.asar notice inventory entries'
    )
    const mainBundle = asar.extractFile(appAsar, 'out/main/index.js').toString('utf8')
    for (const required of [
      'out/main/index.js',
      'out/preload/index.js',
      'out/renderer/index.html'
    ]) {
      assertInvariant(entries.includes(required), `asar-${required}`, required)
    }
    const helperMetadata = asar.statFile(appAsar, 'resources/native/overlay-native-helpers.node')
    assertInvariant(
      helperMetadata.unpacked === true,
      'native-helper-asar-unpacked',
      'asar metadata'
    )
    const captureMetadata = asar.statFile(appAsar, 'resources/native/microphone-capture.node')
    assertInvariant(
      captureMetadata.unpacked === true,
      'native-capture-asar-unpacked',
      'asar metadata'
    )
    assertInvariant(
      !entries.some((entry) => /(^|\/)(models?|[^/]+\.(?:bin|gguf))$/i.test(entry)),
      'no-bundled-models',
      'app.asar contains no downloadable models'
    )
    assertInvariant(
      !entries.some((entry) => /whisper-cli|whisper-node|ffmpeg/i.test(entry)),
      'no-runtime-build-tools-in-asar',
      'app.asar excludes Whisper CLI source/runtime wrappers and FFmpeg packages'
    )
    assertInvariant(
      !/require\(['"]electron-store['"]\)/.test(mainBundle),
      'electron-store-bundled-for-main',
      "main bundle must not externalize electron-store across Electron's CommonJS/ESM boundary"
    )
    assertInvariant(
      !/require\(['"]active-win['"]\)/.test(mainBundle) && !hasNodeModulePackage('active-win/'),
      'no-active-win-accessibility-runtime',
      'app.asar excludes the active-win Accessibility runtime from recording startup'
    )
    for (const packagePath of [
      '@node-llama-cpp/',
      'node-llama-cpp/',
      'date-fns/',
      '@lexical/',
      'lexical/',
      'lucide-react/',
      'react-router/',
      'react-router-dom/',
      'prismjs/',
      'react/',
      'react-dom/',
      'react-error-boundary/',
      '@babel/runtime/',
      'regenerator-runtime/',
      'tslib/',
      'electron-store/',
      'conf/',
      'type-fest/',
      'ajv/',
      'ajv-formats/',
      'atomically/',
      'debounce-fn/',
      'dot-prop/',
      'env-paths/',
      'json-schema-typed/',
      'uint8array-extras/',
      'stubborn-fs/',
      'when-exit/',
      'mimic-function/',
      'fast-deep-equal/',
      'fast-uri/',
      'json-schema-traverse/',
      'require-from-string/'
    ]) {
      assertInvariant(
        !hasNodeModulePackage(packagePath),
        `no-renderer-only-${packagePath.replaceAll('/', '-').replace('@', 'scope-')}`,
        `app.asar excludes renderer-bundled ${packagePath}`
      )
    }
  }
}

console.log(
  JSON.stringify(
    { suite: 'packaged-artifact-invariants', artifactRoot: artifactRoot ?? null, checks, failures },
    null,
    2
  )
)
if (failures.length > 0) process.exitCode = 1
