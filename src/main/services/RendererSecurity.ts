/**
 * Renderer security policy shared by WindowManager and IPC authorization.
 * Keep URL parsing here rather than comparing prefixes so credentials and lookalike
 * schemes cannot bypass the policy.
 */

export interface RendererFrameLike {
  isMainFrame?: boolean
  processId?: number
  routingId?: number
  url: string
}

export interface IpcSenderEventLike {
  sender: { id: number; getURL(): string; mainFrame?: RendererFrameLike }
  senderFrame?: RendererFrameLike | null
}

export interface IpcSenderAuthorizer {
  assertTrustedRenderer(event: IpcSenderEventLike): void
}

export interface OnboardingIpcSenderAuthorizer extends IpcSenderAuthorizer {
  assertTrustedOnboardingRenderer(event: IpcSenderEventLike): void
}

export function isSenderMainFrame(event: IpcSenderEventLike): boolean {
  const frame = event.senderFrame
  if (!frame) return false
  const mainFrame = event.sender.mainFrame
  if (!mainFrame) return frame.isMainFrame === true
  return (
    frame === mainFrame ||
    (typeof frame.processId === 'number' &&
      typeof frame.routingId === 'number' &&
      frame.processId === mainFrame.processId &&
      frame.routingId === mainFrame.routingId)
  )
}

export function isAllowedExternalUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.hostname.length > 0
    )
  } catch {
    return false
  }
}

/** Only the app entry document may navigate; hash routes remain renderer-local. */
export function isAllowedAppUrl(candidate: string, entrypoint: string): boolean {
  try {
    const target = new URL(candidate)
    const entry = new URL(entrypoint)
    return (
      target.protocol === entry.protocol &&
      target.origin === entry.origin &&
      target.pathname === entry.pathname &&
      target.username.length === 0 &&
      target.password.length === 0
    )
  } catch {
    return false
  }
}

/**
 * Use this at privileged IPC boundaries. It deliberately throws a generic error:
 * a hostile page must not receive details about trusted renderer identities.
 */
export function requireTrustedRenderer(
  authorizer: IpcSenderAuthorizer,
  event: IpcSenderEventLike
): void {
  authorizer.assertTrustedRenderer(event)
}

/** Privileged onboarding capabilities are unavailable to other trusted app windows. */
export function requireTrustedOnboardingRenderer(
  authorizer: OnboardingIpcSenderAuthorizer,
  event: IpcSenderEventLike
): void {
  authorizer.assertTrustedOnboardingRenderer(event)
}
