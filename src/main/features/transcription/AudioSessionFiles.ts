import { randomUUID } from 'crypto'
import { join } from 'path'

/** Keep renderer-to-main audio below the cloud provider's documented file limit. */
export const MAX_SESSION_AUDIO_BLOB_BYTES = 25 * 1024 * 1024

export interface SessionAudioPaths {
  rawPath: string
  convertedPath: string
  transcriptPath: string
}

export interface AudioBlobClaimSession {
  acceptAudioBlob(sessionId: string): boolean
}

export type SessionAudioBlobAdmission = 'accepted' | 'oversized' | 'rejected'

/**
 * Produces per-processing-attempt paths without deriving a filename from
 * transcript or application data. `suffix` is injectable for deterministic
 * tests only; production uses a UUID.
 */
export function createSessionAudioPaths(
  sessionId: string,
  temporaryDirectory: string,
  suffix = randomUUID()
): SessionAudioPaths {
  const fileStem = `saywave-${sessionId}-${suffix}`
  const convertedPath = join(temporaryDirectory, `${fileStem}-16khz.wav`)
  return {
    rawPath: join(temporaryDirectory, `${fileStem}.wav`),
    convertedPath,
    transcriptPath: `${convertedPath}.txt`
  }
}

export function isSessionAudioBufferSizeAllowed(buffer: Uint8Array): boolean {
  return buffer.byteLength <= MAX_SESSION_AUDIO_BLOB_BYTES
}

/**
 * Claims a renderer blob before checking its size. This makes an oversized
 * submission a one-time recoverable processing error instead of leaving the
 * session active for a duplicate event to race it.
 */
export function claimSessionAudioBlob(
  session: AudioBlobClaimSession,
  sessionId: string,
  buffer: Uint8Array
): SessionAudioBlobAdmission {
  if (!session.acceptAudioBlob(sessionId)) return 'rejected'
  return isSessionAudioBufferSizeAllowed(buffer) ? 'accepted' : 'oversized'
}
