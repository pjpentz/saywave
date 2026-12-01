export type DevelopmentLaunchSurface = 'onboarding' | 'full-app' | 'tray-only'

export interface DevelopmentLaunchContext {
  electronViteRendererUrl: string | undefined
  isPackaged: boolean
  hasE2eFixtureLaunch: boolean
  hasPackagedSmokeLaunch: boolean
}

/**
 * electron-vite only supplies its renderer URL for `electron-vite dev`. `is.dev`
 * also includes unpackaged previews, which must retain normal production startup.
 */
export const isNormalDevelopmentLaunch = (context: DevelopmentLaunchContext): boolean =>
  Boolean(context.electronViteRendererUrl) &&
  !context.isPackaged &&
  !context.hasE2eFixtureLaunch &&
  !context.hasPackagedSmokeLaunch

export const resolveUserDataDirectoryName = (development: boolean): string =>
  development ? 'Saywave-Development' : 'Saywave'

export const resolveDevelopmentLaunchSurface = (
  development: boolean,
  onboardingCompleted: boolean
): DevelopmentLaunchSurface => {
  if (!development) return onboardingCompleted ? 'tray-only' : 'onboarding'
  return onboardingCompleted ? 'full-app' : 'onboarding'
}
