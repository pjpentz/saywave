export type DefaultMicrophoneNameResult =
  | { status: 'success'; name: string | null }
  | { status: 'error'; code: 'MICROPHONE_NAME_UNAVAILABLE'; name: null }
