import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

/**
 * A small lint over renderer-hardening configuration that has no runtime seam to
 * test through: window construction flags, the preload surface, and the CSP are
 * literal text in the files below. Behavior at those boundaries (sender
 * authorization, navigation policy, payload validation) is exercised by
 * rendererSecurity and rendererPayloadValidation, which run real code.
 */
const projectRoot = resolve(import.meta.dirname, '..')
const readSource = (relativePath: string): string =>
  readFileSync(join(projectRoot, relativePath), 'utf8')

const windowManager = readSource('src/main/services/WindowManager.ts')
const preload = readSource('src/preload/index.ts')
const rendererHtml = readSource('src/renderer/index.html')

const count = (source: string, pattern: RegExp): number => (source.match(pattern) ?? []).length

test('every constructed renderer window is sandboxed, context-isolated, and Node-free', () => {
  const windows = count(windowManager, /new BrowserWindow\(/g)
  assert.ok(windows > 0, 'WindowManager must construct the renderer windows')
  assert.equal(count(windowManager, /sandbox:\s*true/g), windows)
  assert.equal(count(windowManager, /contextIsolation:\s*true/g), windows)
  assert.equal(count(windowManager, /nodeIntegration:\s*false/g), windows)
})

test('preload exposes only named operations, not generic IPC or Electron APIs', () => {
  assert.doesNotMatch(preload, /send:\s*\(channel, \.\.\.args\)/)
  assert.doesNotMatch(preload, /invoke:\s*\(channel, \.\.\.args\)/)
  assert.doesNotMatch(preload, /on:\s*\(channel: string/)
  assert.doesNotMatch(preload, /exposeInMainWorld\('electron'/)
})

test('new windows are denied and same-window navigation is subject to URL policy', () => {
  assert.match(
    windowManager,
    /setWindowOpenHandler\(\(details\) => \{[\s\S]*return \{ action: 'deny' \}/
  )
  assert.match(windowManager, /webContents\.on\('will-navigate'/)
  assert.match(windowManager, /webContents\.on\('will-redirect'/)
  assert.match(windowManager, /isAllowedExternalUrl/)
})

test('renderer CSP is present and limits loading to local application content', () => {
  assert.match(rendererHtml, /http-equiv="Content-Security-Policy"/)
  assert.match(rendererHtml, /default-src 'self'/)
  assert.match(rendererHtml, /script-src 'self'/)
  assert.equal(rendererHtml.includes('unsafe-eval'), false)
  assert.equal(rendererHtml.includes('http:'), false)
})
