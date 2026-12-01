import { OPENAI_REFINEMENT_MODELS } from './constants'
import type { Prompt } from './types/prompts'

export const MAX_IPC_ID_LENGTH = 128
export const MAX_PROMPT_NAME_LENGTH = 256
export const MAX_PROMPT_TEXT_LENGTH = 20_000
export const MAX_PROMPT_BUNDLE_IDS = 64
export const MAX_PROMPT_COUNT = 100
export const MAX_BUNDLE_ID_LENGTH = 255
export const MAX_APP_NAME_LENGTH = 256
export const MAX_API_KEY_LENGTH = 1_024
export const MAX_IMPROVEMENT_TEXT_LENGTH = 200_000
export const MAX_IMPROVEMENT_INSTRUCTIONS_LENGTH = 20_000
export const MAX_HISTORY_TEXT_LENGTH = 200_000
export const MAX_SESSION_MESSAGE_LENGTH = 2_048
export const MAX_OVERLAY_COORDINATE = 100_000
export const MAX_OVERLAY_DIMENSION = 10_000

export const isBoundedString = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && value.length <= maxLength

export const isBoundedIdentifier = (value: unknown): value is string =>
  isBoundedString(value, MAX_IPC_ID_LENGTH) &&
  value.length > 0 &&
  [...value].every((character) => {
    const code = character.charCodeAt(0)
    return code > 31 && code !== 127
  })

export const isNullableBoundedIdentifier = (value: unknown): value is string | null =>
  value === null || isBoundedIdentifier(value)

export const isModelIdentifier = (value: unknown): value is string => isBoundedIdentifier(value)

export const isApiKeyPayload = (value: unknown): value is string =>
  isBoundedString(value, MAX_API_KEY_LENGTH) && value.trim().length > 0

/**
 * Shape an API key must have to be usable at all. A key travels in an HTTP header, so a character
 * outside printable ASCII cannot be sent: the request throws locally before it reaches the
 * provider. A space or control character inside a key is a paste artifact for the same reason.
 * Surrounding whitespace is trimmed by the caller before this check, never rejected outright.
 */
export const hasApiKeyShape = (value: unknown): value is string =>
  isBoundedString(value, MAX_API_KEY_LENGTH) &&
  value.length > 0 &&
  [...value].every((character) => {
    const code = character.codePointAt(0) ?? 0
    return code >= 0x21 && code <= 0x7e
  })

export const isImprovementText = (value: unknown): value is string =>
  isBoundedString(value, MAX_IMPROVEMENT_TEXT_LENGTH)

export const isImprovementInstructions = (value: unknown): value is string =>
  isBoundedString(value, MAX_IMPROVEMENT_INSTRUCTIONS_LENGTH)

export const isHistoryText = (value: unknown): value is string =>
  isBoundedString(value, MAX_HISTORY_TEXT_LENGTH)

/**
 * Display names captured for bound apps: a flat bundle-ID-to-name record, bounded the same way the
 * bundle-ID list is. "__proto__" is refused outright rather than trusted to stay an own property
 * through every clone and merge the value passes through.
 */
const isAppNameRecord = (value: unknown): value is Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.entries(value as Record<string, unknown>)
  return (
    entries.length <= MAX_PROMPT_BUNDLE_IDS &&
    entries.every(
      ([bundleId, appName]) =>
        bundleId !== '__proto__' &&
        isBoundedString(bundleId, MAX_BUNDLE_ID_LENGTH) &&
        bundleId.length > 0 &&
        isBoundedString(appName, MAX_APP_NAME_LENGTH) &&
        appName.length > 0
    )
  )
}

export const isPromptPayload = (value: unknown): value is Prompt => {
  if (!value || typeof value !== 'object') return false
  const prompt = value as Partial<Prompt>
  return (
    isBoundedIdentifier(prompt.id) &&
    prompt.id !== 'general' &&
    isBoundedString(prompt.name, MAX_PROMPT_NAME_LENGTH) &&
    prompt.name.trim().length > 0 &&
    isBoundedString(prompt.text, MAX_PROMPT_TEXT_LENGTH) &&
    typeof prompt.applyAutomatically === 'boolean' &&
    (prompt.appBundleIds === undefined ||
      (Array.isArray(prompt.appBundleIds) &&
        prompt.appBundleIds.length <= MAX_PROMPT_BUNDLE_IDS &&
        prompt.appBundleIds.every(
          (bundleId) => isBoundedString(bundleId, MAX_BUNDLE_ID_LENGTH) && bundleId.length > 0
        ))) &&
    (prompt.appNames === undefined || isAppNameRecord(prompt.appNames)) &&
    (prompt.model === undefined ||
      OPENAI_REFINEMENT_MODELS.some((model) => model.id === prompt.model))
  )
}

export const isSaneOverlayRect = (value: unknown): boolean => {
  if (!value || typeof value !== 'object') return false
  const rect = value as { x?: unknown; y?: unknown; width?: unknown; height?: unknown }
  return (
    typeof rect.x === 'number' &&
    Number.isFinite(rect.x) &&
    Math.abs(rect.x) <= MAX_OVERLAY_COORDINATE &&
    typeof rect.y === 'number' &&
    Number.isFinite(rect.y) &&
    Math.abs(rect.y) <= MAX_OVERLAY_COORDINATE &&
    typeof rect.width === 'number' &&
    Number.isFinite(rect.width) &&
    rect.width > 0 &&
    rect.width <= MAX_OVERLAY_DIMENSION &&
    typeof rect.height === 'number' &&
    Number.isFinite(rect.height) &&
    rect.height > 0 &&
    rect.height <= MAX_OVERLAY_DIMENSION
  )
}
