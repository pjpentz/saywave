import assert from 'node:assert/strict'
import test from 'node:test'

import { SafeLogger, type SafeLoggerSink } from '../src/main/services/SafeLogger.ts'

const sentinel = 'SENTINEL_API_KEY_AND_TRANSCRIPT'

test('normal logging emits only stable redacted event codes and debug requires an explicit switch', () => {
  const events: string[] = []
  const sink: SafeLoggerSink = {
    log: (value) => events.push(value),
    warn: (value) => events.push(value),
    error: (value) => events.push(value)
  }
  const original = process.env.SAYWAVE_DEBUG_LOGS
  delete process.env.SAYWAVE_DEBUG_LOGS
  try {
    const logger = new SafeLogger('PrivacyTest', sink)
    logger.info('download-started')
    logger.warn('download-failed')
    logger.error('checksum-rejected')
    logger.warn(sentinel)
    assert.deepEqual(events, [
      '[PrivacyTest] download-failed',
      '[PrivacyTest] checksum-rejected',
      '[PrivacyTest] redacted-event'
    ])
    assert.equal(events.join(' ').includes(sentinel), false)

    process.env.SAYWAVE_DEBUG_LOGS = '1'
    logger.info(sentinel)
    assert.equal(events.at(-1), '[PrivacyTest] redacted-event')
    assert.equal(events.join(' ').includes(sentinel), false)
  } finally {
    if (original === undefined) delete process.env.SAYWAVE_DEBUG_LOGS
    else process.env.SAYWAVE_DEBUG_LOGS = original
  }
})
