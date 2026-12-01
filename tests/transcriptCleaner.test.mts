import assert from 'node:assert/strict'
import test from 'node:test'

import { cleanTranscript } from '../src/main/features/transcription/TranscriptCleaner.ts'

test('cleaner applies representative filler, repetition, and false-start repairs', () => {
  const cases = [
    ['um uh well I think we should um do this', 'well I think we should do this'],
    ['like like like really good solution', 'like really good solution'],
    [
      'wordslike, or, that is like the low value stuff',
      'words like, or, that is like the low value stuff'
    ],
    ['I I I need to update the web site', 'I need to update the website']
  ] as const

  for (const [input, expected] of cases) {
    assert.equal(cleanTranscript(input), expected)
  }
})

test('cleaner preserves technical atoms while normalizing known terms', () => {
  const cases = [
    // Baseline defect: final whitespace normalization collapses Markdown newlines.
    // Preserve this observed behavior here until a deliberate cleaner change owns it.
    [
      '- Keep `npm run test`\n- Visit https://example.com/a?b=1',
      '- Keep `npm run test` - Visit https://example.com/a?b=1'
    ],
    [
      'Email foo@example.com and ask NASA about 2026 product X.',
      'Email foo@example.com and ask NASA about 2026 product X.'
    ],
    ['Configure the data base and user name.', 'Configure the database and username.'],
    ['', ''],
    ['ok', 'ok'],
    ['I like the interface and it looks alike.', 'I like the interface and it looks alike.']
  ] as const

  for (const [input, expected] of cases) {
    assert.equal(cleanTranscript(input), expected)
  }
})

test('cleaner remains bounded for a long transcript and does not log its contents', () => {
  const sentinel = 'SECRET_TRANSCRIPT_SHOULD_NOT_BE_LOGGED'
  const input = `${sentinel} ${'word '.repeat(10_000)}`
  const logs: unknown[][] = []
  const originalLog = console.log
  console.log = (...args: unknown[]): void => {
    logs.push(args)
  }

  try {
    const cleaned = cleanTranscript(input)
    assert.ok(cleaned.startsWith(sentinel))
    assert.ok(cleaned.length > sentinel.length)
  } finally {
    console.log = originalLog
  }

  assert.equal(logs.length, 0, 'routine transcript cleaning should not emit diagnostics')
  assert.equal(logs.flat().join(' ').includes(sentinel), false)
})
