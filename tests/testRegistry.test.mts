import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

const projectRoot = resolve(import.meta.dirname, '..')
const runner = readFileSync(join(projectRoot, 'scripts/run-node-tests.mjs'), 'utf8')

const registered = new Set(
  [...runner.matchAll(/'(tests\/[^']+\.test\.mts)'/g)].map((match) => match[1])
)
const present = readdirSync(join(projectRoot, 'tests'))
  .filter((file) => file.endsWith('.test.mts'))
  .map((file) => `tests/${file}`)

/**
 * `scripts/run-node-tests.mjs` names its files explicitly rather than globbing, so a new test file
 * runs only once it is added to a group. Two files had been sitting unrun long enough to drift and
 * start failing, which nothing reported because no command ever loaded them. A test file that no
 * gate runs is worse than no test file: it reads as coverage while guarding nothing.
 */
test('every test file belongs to a group the gate actually runs', () => {
  const orphaned = present.filter((file) => !registered.has(file))
  assert.deepEqual(
    orphaned,
    [],
    `add these to a group in scripts/run-node-tests.mjs, or delete them: ${orphaned.join(', ')}`
  )
})

test('no group names a test file that no longer exists', () => {
  const missing = [...registered].filter((file) => !present.includes(file)).sort()
  assert.deepEqual(
    missing,
    [],
    `remove these from scripts/run-node-tests.mjs: ${missing.join(', ')}`
  )
})

/**
 * A test that reads application source as text and regex-matches it executes no code, so it
 * cannot catch a bug; it only breaks on edits. A cleanup in September 2026 removed about 2,500
 * lines of them. The two configuration lints below are deliberate and small; anything else that
 * needs application source as text should become a behavior test through an injected port instead.
 */
const SOURCE_TEXT_LINT_FILES = new Set([
  'tests/securityBaseline.test.mts',
  // This checker mentions the pattern it looks for.
  'tests/testRegistry.test.mts'
])

test('no test reads application source files as text', () => {
  const offenders = present.filter((file) => {
    if (SOURCE_TEXT_LINT_FILES.has(file)) return false
    const source = readFileSync(join(projectRoot, file), 'utf8')
    if (!/\breadFileSync\b|\breadFile\b/.test(source)) return false
    // Drop import statements, including the closing from-line of a multi-line import.
    const withoutImports = source.replace(/^(?:import\b|\s*\}?\s*from\s+['"])[^\n]*\n/gm, '')
    return /['"`](?:\.\.\/)?src\//.test(withoutImports)
  })
  assert.deepEqual(
    offenders,
    [],
    `turn these into behavior tests instead of matching source text: ${offenders.join(', ')}`
  )
})
