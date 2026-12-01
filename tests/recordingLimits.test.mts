import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getElapsedRecordingSeconds,
  getRecordingLimitStage,
  RECORDING_LIMIT_NOTICE,
  RECORDING_LIMIT_SECONDS,
  RECORDING_WARNING_SECONDS
} from '../src/common/recordingLimits.ts'
import { getLimitNoticeSize, shouldPlaceLimitNoticeAbove } from '../src/common/overlayGeometry.ts'
import { MAX_SESSION_AUDIO_BLOB_BYTES } from '../src/main/features/transcription/AudioSessionFiles.ts'

const CAPTURE_BYTES_PER_SECOND = 16000 * 1 * 2

test('the hard limit leaves headroom under the blob budget it exists to protect', () => {
  const secondsAllowedByBlobCap = MAX_SESSION_AUDIO_BLOB_BYTES / CAPTURE_BYTES_PER_SECOND
  assert.ok(
    RECORDING_LIMIT_SECONDS < secondsAllowedByBlobCap,
    'stopping at the limit must not itself produce an oversized blob'
  )
  // The in-flight tail plus one late tick has to fit in the remaining budget.
  assert.ok(secondsAllowedByBlobCap - RECORDING_LIMIT_SECONDS >= 30)
  assert.ok(RECORDING_WARNING_SECONDS < RECORDING_LIMIT_SECONDS)
})

test('stages change exactly at their thresholds', () => {
  assert.equal(getRecordingLimitStage(0), 'normal')
  assert.equal(getRecordingLimitStage(RECORDING_WARNING_SECONDS - 1), 'normal')
  assert.equal(getRecordingLimitStage(RECORDING_WARNING_SECONDS), 'warning')
  assert.equal(getRecordingLimitStage(RECORDING_LIMIT_SECONDS - 1), 'warning')
  assert.equal(getRecordingLimitStage(RECORDING_LIMIT_SECONDS), 'reached')
  assert.equal(getRecordingLimitStage(RECORDING_LIMIT_SECONDS + 600), 'reached')
})

test('elapsed time is derived from the start instant, so a suspended renderer catches up', () => {
  const startedAt = 1_000_000
  assert.equal(getElapsedRecordingSeconds(startedAt, startedAt), 0)
  assert.equal(getElapsedRecordingSeconds(startedAt, startedAt + 1500), 1)
  // A machine asleep across the limit resolves straight to 'reached' rather than
  // needing the ticks it missed.
  const afterSleep = getElapsedRecordingSeconds(startedAt, startedAt + 20 * 60 * 1000)
  assert.equal(getRecordingLimitStage(afterSleep), 'reached')
  // A clock stepping backwards must not produce a negative elapsed time.
  assert.equal(getElapsedRecordingSeconds(startedAt, startedAt - 5000), 0)
})

test('the notice states the limit in one short finite sentence', () => {
  assert.equal(RECORDING_LIMIT_NOTICE, 'Dictation stops at 13 minutes')
  assert.ok(RECORDING_LIMIT_NOTICE.length < 60)
})

test('the notice sits above the pill unless the pill is too near the top to fit it', () => {
  const { height } = getLimitNoticeSize()
  const workArea = { x: 0, y: 0, width: 1440, height: 900 }
  const pillNearBottom = { x: 544, y: 812, width: 352, height: 48 }
  const pillAtTop = { x: 544, y: 4, width: 352, height: 48 }
  assert.equal(shouldPlaceLimitNoticeAbove(pillNearBottom, workArea, height), true)
  assert.equal(shouldPlaceLimitNoticeAbove(pillAtTop, workArea, height), false)
})
