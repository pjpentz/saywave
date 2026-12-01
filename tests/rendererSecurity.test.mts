import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isAllowedAppUrl,
  isAllowedExternalUrl,
  isSenderMainFrame,
  requireTrustedRenderer
} from '../src/main/services/RendererSecurity.ts'

test('navigation policy keeps hash routes local and blocks hostile local documents', () => {
  const entrypoint = 'file:///app/renderer/index.html'
  assert.equal(isAllowedAppUrl(`${entrypoint}#/settings`, entrypoint), true)
  assert.equal(isAllowedAppUrl('file:///tmp/hostile.html', entrypoint), false)
  assert.equal(isAllowedAppUrl('https://attacker.example/', entrypoint), false)
})

test('external URL policy permits only credential-free HTTPS URLs', () => {
  const credentialedUrl = new URL('https://example.com')
  credentialedUrl.username = 'fixture-user'
  credentialedUrl.password = 'fixture-password'
  assert.equal(isAllowedExternalUrl('https://example.com/docs'), true)
  assert.equal(isAllowedExternalUrl('http://example.com'), false)
  assert.equal(isAllowedExternalUrl(credentialedUrl.toString()), false)
  assert.equal(isAllowedExternalUrl('file:///tmp/hostile.html'), false)
  assert.equal(isAllowedExternalUrl('saywave://settings'), false)
})

test('hostile local content cannot pass the sender authorization boundary', () => {
  const trustedEntry = 'file:///app/renderer/index.html'
  const authorizer = {
    assertTrustedRenderer(event: { senderFrame?: { isMainFrame?: boolean; url: string } | null }) {
      if (event.senderFrame?.isMainFrame !== true || event.senderFrame.url !== trustedEntry) {
        throw new Error('Unauthorized renderer')
      }
    }
  }
  assert.doesNotThrow(() =>
    requireTrustedRenderer(authorizer, {
      sender: { id: 1, getURL: () => trustedEntry },
      senderFrame: { isMainFrame: true, url: trustedEntry }
    })
  )
  assert.throws(() =>
    requireTrustedRenderer(authorizer, {
      sender: { id: 1, getURL: () => 'file:///tmp/hostile.html' },
      senderFrame: { isMainFrame: true, url: 'file:///tmp/hostile.html' }
    })
  )
})

test('sender authorization identifies the Electron main frame by routing identity', () => {
  const mainFrame = {
    isMainFrame: false,
    processId: 7,
    routingId: 11,
    url: 'file:///app/renderer/index.html'
  }
  assert.equal(
    isSenderMainFrame({
      sender: { id: 1, getURL: () => mainFrame.url, mainFrame },
      senderFrame: { ...mainFrame }
    }),
    true
  )
  assert.equal(
    isSenderMainFrame({
      sender: { id: 1, getURL: () => mainFrame.url, mainFrame },
      senderFrame: { ...mainFrame, routingId: 12 }
    }),
    false
  )
})
