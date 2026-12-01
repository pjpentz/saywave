import type { ReadinessSnapshot } from '@common/types/readiness'

/**
 * The overlay only exposes Transforms when OpenAI credential metadata says they can run.
 */
export interface TransformCapability {
  openAiConfigured: boolean
}

export const getTransformCapability = (
  openAiKeyStatus: ReadinessSnapshot['openAiKeyStatus']
): TransformCapability => ({
  openAiConfigured: openAiKeyStatus === 'configured'
})

export const isTransformCapabilityAvailable = (capability: TransformCapability): boolean =>
  capability.openAiConfigured
