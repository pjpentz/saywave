import type { Session, WebContents } from 'electron'

/** Which Saywave surface a Chromium permission request comes from. */
export type PermissionRequester = 'onboarding' | 'app' | 'unknown'

export interface PermissionRequestFacts {
  permission: string
  requester: PermissionRequester
  /** Media kinds the request covers; empty when Chromium does not say. */
  mediaTypes: readonly string[]
}

/**
 * Chromium grants every web permission unless the app says otherwise. Saywave's windows need two:
 * writing to the clipboard for an explicit Copy, and audio-only microphone access for the Getting
 * Started level meter. Dictation itself records in the main process, so no other window, including
 * the overlay, may open the microphone, read the clipboard, or use any other browser permission.
 */
export const isPermissionAllowed = ({
  permission,
  requester,
  mediaTypes
}: PermissionRequestFacts): boolean => {
  if (requester === 'unknown') return false
  if (permission === 'clipboard-sanitized-write') return true
  if (permission === 'media') {
    return requester === 'onboarding' && mediaTypes.every((type) => type === 'audio')
  }
  return false
}

export interface PermissionWindowIdentity {
  isOnboardingSender(senderId: number): boolean
}

const requesterFor = (
  webContents: WebContents | null,
  windows: PermissionWindowIdentity
): PermissionRequester => {
  if (!webContents || webContents.isDestroyed()) return 'unknown'
  return windows.isOnboardingSender(webContents.id) ? 'onboarding' : 'app'
}

const checkMediaTypes = (mediaType: string | undefined): string[] =>
  mediaType === 'audio' || mediaType === 'video' ? [mediaType] : []

/** Installs the deny-by-default permission policy on the session every Saywave window uses. */
export const installPermissionPolicy = (
  session: Pick<Session, 'setPermissionRequestHandler' | 'setPermissionCheckHandler'>,
  windows: PermissionWindowIdentity
): void => {
  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    const requester = requesterFor(webContents, windows)
    callback(isPermissionAllowed({ permission, requester, mediaTypes }))
  })
  session.setPermissionCheckHandler((webContents, permission, _origin, details) => {
    const requester = requesterFor(webContents, windows)
    return isPermissionAllowed({
      permission,
      requester,
      mediaTypes: checkMediaTypes(details.mediaType)
    })
  })
}
