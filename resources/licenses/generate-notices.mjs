import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

/* eslint-disable @typescript-eslint/explicit-function-return-type -- This executable .mjs helper cannot use TypeScript return annotations. */

const require = createRequire(import.meta.url)
const sourceRoot = resolve(process.argv[2] ?? '')
const artifactRoot = resolve(process.argv[3] ?? '')

if (!existsSync(join(sourceRoot, 'node_modules')) || !existsSync(artifactRoot)) {
  throw new Error('Usage: node generate-notices.mjs <matching-source-root> <packaged-app-root>')
}

const lock = JSON.parse(readFileSync(join(sourceRoot, 'package-lock.json'), 'utf8'))
const asar = require(join(sourceRoot, 'node_modules/@electron/asar'))
const archive = join(artifactRoot, 'Contents/Resources/app.asar')
const unpacked = join(artifactRoot, 'Contents/Resources/app.asar.unpacked')
const archiveEntries = new Set(
  asar.listPackage(archive).map((entry) => entry.replaceAll('\\', '/').replace(/^\//, ''))
)

const licensePattern = /^(license|copying|notice|copyrightnotice)([._-]|$)/i
const included = new Map()
const sourcePackagesByIdentity = new Map()

for (const [lockPath, metadata] of Object.entries(lock.packages)) {
  if (!lockPath.startsWith('node_modules/')) continue
  const packageJsonPath = join(sourceRoot, lockPath, 'package.json')
  if (!existsSync(packageJsonPath)) continue
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  const identity = `${packageJson.name}@${metadata.version}`
  const candidates = sourcePackagesByIdentity.get(identity) ?? []
  candidates.push(lockPath)
  sourcePackagesByIdentity.set(identity, candidates)
}

for (const candidates of sourcePackagesByIdentity.values()) candidates.sort()

const addIncludedPackage = (lockPath, metadata, sourceLockPath, location) => {
  const entry = included.get(lockPath) ?? {
    lockPath,
    metadata,
    sourceLockPath,
    locations: new Set()
  }
  entry.locations.add(location)
  included.set(lockPath, entry)
}

const addFinalPackage = (packagePath, packageJson, location) => {
  const candidates = sourcePackagesByIdentity.get(`${packageJson.name}@${packageJson.version}`)
  if (!candidates || candidates.length === 0) {
    throw new Error(`No matching package-lock entry for ${packageJson.name}@${packageJson.version}`)
  }
  const sourceLockPath = candidates[0]
  addIncludedPackage(
    `node_modules/${packagePath}`,
    lock.packages[sourceLockPath],
    sourceLockPath,
    location
  )
}

for (const entry of archiveEntries) {
  if (!entry.startsWith('node_modules/') || !entry.endsWith('/package.json')) continue
  const packagePath = entry.slice('node_modules/'.length, -'/package.json'.length)
  addFinalPackage(
    packagePath,
    JSON.parse(asar.extractFile(archive, entry).toString('utf8')),
    'app.asar'
  )
}

const unpackedEntries = existsSync(unpacked)
  ? readdirSync(unpacked, { recursive: true }).map((entry) => entry.replaceAll('\\', '/'))
  : []
for (const entry of unpackedEntries) {
  if (!entry.startsWith('node_modules/') || !entry.endsWith('/package.json')) continue
  const packagePath = entry.slice('node_modules/'.length, -'/package.json'.length)
  addFinalPackage(
    packagePath,
    JSON.parse(readFileSync(join(unpacked, entry), 'utf8')),
    'app.asar.unpacked'
  )
}

const resolveLockDependency = (fromLockPath, dependencyName) => {
  let packageDirectory = fromLockPath
  while (packageDirectory) {
    const candidate = `${packageDirectory}/node_modules/${dependencyName}`
    if (lock.packages[candidate]) return candidate
    const parentNodeModules = packageDirectory.lastIndexOf('/node_modules/')
    packageDirectory = parentNodeModules === -1 ? '' : packageDirectory.slice(0, parentNodeModules)
  }
  const rootCandidate = `node_modules/${dependencyName}`
  if (lock.packages[rootCandidate]) return rootCandidate
  return null
}

const addDependencyClosure = (rootLockPath, location) => {
  const pending = [rootLockPath]
  const visited = new Set()
  while (pending.length > 0) {
    const lockPath = pending.pop()
    if (!lockPath || visited.has(lockPath)) continue
    visited.add(lockPath)

    const metadata = lock.packages[lockPath]
    if (!metadata) continue
    addIncludedPackage(lockPath, metadata, lockPath, location)
    for (const dependencyName of Object.keys(metadata.dependencies ?? {})) {
      const dependencyPath = resolveLockDependency(lockPath, dependencyName)
      if (dependencyPath) pending.push(dependencyPath)
    }
  }
}

// electron.vite keeps this ESM-only dependency in out/main. The renderer roots
// are the packages imported by src/renderer and therefore bundled into its outputs.
for (const root of ['electron-store'])
  addDependencyClosure(`node_modules/${root}`, 'out/main bundle')
for (const root of [
  '@lexical/code',
  '@lexical/link',
  '@lexical/list',
  '@lexical/markdown',
  '@lexical/react',
  '@lexical/rich-text',
  'lexical',
  'lucide-react',
  'react',
  'react-dom',
  'react-router-dom'
]) {
  addDependencyClosure(`node_modules/${root}`, 'out/renderer bundles')
}

const includedEntries = [...included.values()].sort((left, right) =>
  left.lockPath.localeCompare(right.lockPath)
)
const electronPackage = JSON.parse(
  readFileSync(join(sourceRoot, 'node_modules/electron/package.json'), 'utf8')
)

const unresolved = []
const licenseSections = []
const mitFallback = `MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

for (const entry of includedEntries) {
  const sourcePackage = join(sourceRoot, entry.sourceLockPath)
  const licenseFiles = readdirSync(sourcePackage)
    .filter((file) => licensePattern.test(file))
    .filter((file) => existsSync(join(sourcePackage, file)))
    .sort()

  if (licenseFiles.length === 0) {
    unresolved.push(entry)
    continue
  }

  const material = licenseFiles
    .map(
      (file) =>
        `FILE: ${file}\n\n${readFileSync(join(sourcePackage, file), 'utf8')
          .replaceAll('\r\n', '\n')
          .replaceAll('\r', '\n')
          .trimEnd()}\n`
    )
    .join('\n')
  licenseSections.push({ entry, material })
}

const lines = [
  'SAYWAVE THIRD-PARTY NOTICES',
  '==========================',
  '',
  'Generated from package-lock.json, the matching local installation, and the final macOS arm64 app.asar.',
  'The inventory is the union of final external package paths plus package-lock dependency closures bundled into out/renderer and out/main.',
  `It covers ${includedEntries.length} npm package instances.`,
  "Electron's MIT LICENSE appears below. ELECTRON-CHROMIUM-LICENSES.html contains Electron's Chromium notices.",
  'The separately packaged whisper.cpp license remains at ../whisper/licenses/whisper.cpp-MIT.txt.',
  '',
  'PACKAGE INVENTORY',
  '-----------------',
  ...includedEntries.map(
    ({ lockPath, metadata, locations }) =>
      `${lockPath.slice('node_modules/'.length)}@${metadata.version} | ${metadata.license ?? 'license field absent'} | ${[...locations].sort().join(' + ')}`
  ),
  '',
  'VERBATIM LICENSE MATERIAL',
  '-------------------------'
]

for (const { entry, material } of licenseSections) {
  lines.push(
    '',
    `----- ${entry.lockPath.slice('node_modules/'.length)}@${entry.metadata.version} -----`,
    material.trimEnd()
  )
}

lines.push(
  '',
  `----- electron@${electronPackage.version} -----`,
  'FILE: LICENSE',
  '',
  readFileSync(join(sourceRoot, 'node_modules/electron/LICENSE'), 'utf8')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .trimEnd()
)

if (unresolved.length > 0) {
  lines.push('', 'METADATA-DERIVED LICENSE FALLBACKS', '----------------------------------')
  for (const { lockPath, sourceLockPath, metadata } of unresolved) {
    const packageJson = require(join(sourceRoot, sourceLockPath, 'package.json'))
    const attribution = packageJson.author
      ? `Author: ${typeof packageJson.author === 'string' ? packageJson.author : JSON.stringify(packageJson.author)}`
      : 'Author/copyright holder: not supplied by the published package metadata.'
    const repositoryMetadata = packageJson.repository
    const repository = repositoryMetadata
      ? `Repository: ${typeof repositoryMetadata === 'string' ? repositoryMetadata : repositoryMetadata.url}`
      : 'Repository: not supplied by the published package metadata.'
    lines.push(
      '',
      `----- ${lockPath.slice('node_modules/'.length)}@${metadata.version} -----`,
      'The published package contains no LICENSE, COPYING, NOTICE, or CopyrightNotice file.',
      `License declared in package metadata: ${packageJson.license ?? metadata.license ?? 'absent'}`,
      attribution,
      repository,
      '',
      'Full terms from the MIT declaration:',
      '',
      mitFallback
    )
  }
}

writeFileSync(join(import.meta.dirname, 'THIRD-PARTY-NOTICES.txt'), `${lines.join('\n')}\n`)
writeFileSync(
  join(import.meta.dirname, 'ELECTRON-CHROMIUM-LICENSES.html'),
  readFileSync(join(sourceRoot, 'node_modules/electron/dist/LICENSES.chromium.html'))
)
