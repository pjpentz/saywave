/**
 * Carries the transcript whisper had already emitted when its deadline expired.
 *
 * A timeout previously killed the child process and discarded everything it had
 * produced, losing the whole recording. Errors propagate untouched through the
 * provider manager and transcription service, so this reaches the session handler
 * intact. It is deliberately NOT raised for cancellation: a user who discarded a
 * recording must never be handed its text back.
 *
 * It lives in its own leaf module so the session handler can recognise it without
 * importing the provider, which would close an import cycle.
 */
export class PartialLocalTranscriptError extends Error {
  readonly partialTranscript: string

  constructor(partialTranscript: string) {
    super('Local transcription timed out.')
    this.name = 'PartialLocalTranscriptError'
    this.partialTranscript = partialTranscript
  }
}
