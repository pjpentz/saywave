/**
 * Prompt: Represents a reusable AI prompt, optionally mapped to a specific app (by bundleId).
 */
export interface Prompt {
  /** Unique identifier for the prompt */
  id: string
  /** Display name for the prompt */
  name: string
  /** The prompt text/instructions shown to the AI */
  text: string
  /** Whether this prompt should be applied automatically after transcription */
  applyAutomatically: boolean
  /** List of bundle IDs this prompt applies to. The only field prompt-to-app matching reads. */
  appBundleIds?: string[]
  /**
   * Display names for the bound apps, keyed by bundle ID. Captured when the app is picked so the
   * UI can label a binding without waiting on the multi-second installed-app enumeration. Optional
   * and advisory: prompts stored before this field existed simply carry no names, and matching
   * never consults it.
   */
  appNames?: Record<string, string>
  /**
   * Refinement model this transform runs with, one of OPENAI_REFINEMENT_MODELS. Optional so
   * prompts stored before the field existed keep working; absent means the default model.
   */
  model?: string
}

/**
 * Last readable-looking segment of a bundle ID, used only when no real display name is known.
 * "com.apple.Safari" becomes "Safari"; "com.foo.bar-baz" stays "Bar-baz".
 */
export const fallbackAppNameFromBundleId = (bundleId: string): string => {
  const segments = bundleId.split('.')
  const lastSegment = segments[segments.length - 1] ?? bundleId
  return lastSegment.charAt(0).toUpperCase() + lastSegment.slice(1)
}

/**
 * Read a stored display name. Own-property only: a bundle ID such as "toString" must not pick up
 * an inherited member of the record.
 */
export const readStoredAppName = (
  appNames: Readonly<Record<string, string>> | undefined,
  bundleId: string
): string | undefined => {
  if (!appNames || !Object.prototype.hasOwnProperty.call(appNames, bundleId)) return undefined
  const name = appNames[bundleId]
  return typeof name === 'string' && name.length > 0 ? name : undefined
}

/**
 * Resolution order for a binding's label: the name stored with the prompt, then whatever the
 * installed-app enumeration resolved this session, and only then the bundle-ID fragment.
 */
export const resolveAppDisplayName = (
  bundleId: string,
  appNames: Readonly<Record<string, string>> | undefined,
  resolveFromCache: (bundleId: string) => string
): string => readStoredAppName(appNames, bundleId) ?? resolveFromCache(bundleId)

/**
 * Fill in display names a name source can now resolve, leaving already-stored names untouched.
 * Returns undefined when the prompt needs no write, which is what keeps the one-time backfill
 * silent for prompts that are already complete. Names for bundle IDs no longer bound are dropped,
 * so the record never outgrows the binding list.
 */
export const promptWithResolvedAppNames = (
  prompt: Prompt,
  lookupAppName: (bundleId: string) => string | undefined
): Prompt | undefined => {
  const bundleIds = prompt.appBundleIds ?? []
  if (bundleIds.length === 0) return undefined

  const appNames: Record<string, string> = {}
  let resolvedSomethingNew = false

  for (const bundleId of bundleIds) {
    const storedName = readStoredAppName(prompt.appNames, bundleId)
    if (storedName !== undefined) {
      appNames[bundleId] = storedName
      continue
    }
    const resolvedName = lookupAppName(bundleId)
    if (resolvedName) {
      appNames[bundleId] = resolvedName
      resolvedSomethingNew = true
    }
  }

  return resolvedSomethingNew ? { ...prompt, appNames } : undefined
}
