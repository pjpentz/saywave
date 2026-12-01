import { useContext } from 'react'
import { PromptsContextType } from '../contexts/PromptsContext'
import { PromptsContext } from '../contexts/PromptsContext'

/**
 * Hook to access prompts context. Must be used within PromptsProvider.
 */
export function usePrompts(): PromptsContextType {
  const ctx = useContext(PromptsContext)
  if (!ctx) throw new Error('usePrompts must be used within PromptsProvider')
  return ctx
}
