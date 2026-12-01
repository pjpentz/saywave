/**
 * Decides whether a launch runs the capture service at all. Real launches use the
 * native microphone and fixture-audio launches replay a verified WAV through the
 * same service; packaged smoke launches never record and must not build or open
 * the unit, whatever permission the machine has already granted.
 */
export interface CaptureLaunchContext {
  hasPackagedSmokeLaunch: boolean
}

export const shouldUseMainCapture = (context: CaptureLaunchContext): boolean =>
  !context.hasPackagedSmokeLaunch
