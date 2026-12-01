/** Signals that a provider completed normally but found no transcribable speech. */
export class NoSpeechDetectedError extends Error {
  constructor() {
    super('No speech detected.')
    this.name = 'NoSpeechDetectedError'
  }
}
