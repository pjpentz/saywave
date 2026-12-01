import type { Prompt } from '@common/types/prompts'

/**
 * Which transform the pill shows and activates for a session. Pure so the behavior the
 * per-session catalog refresh exists for — a binding saved mid-session selects on the very
 * next dictation — stays testable outside the component: feed the refreshed catalog in and
 * the selection must change. A manual pick always outranks automatic matching, and matching
 * reads only bundle IDs.
 */
export const resolveDisplayedPromptId = (
  prompts: readonly Prompt[],
  activeAppBundleId: string | undefined,
  hasManualPromptOverride: boolean,
  userSelectedPromptId: string | null
): string | null => {
  if (!hasManualPromptOverride && activeAppBundleId) {
    const automatic = prompts.find(
      (prompt) => prompt.applyAutomatically && prompt.appBundleIds?.includes(activeAppBundleId)
    )
    if (automatic) return automatic.id
  }
  return userSelectedPromptId
}
