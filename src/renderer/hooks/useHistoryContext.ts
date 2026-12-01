import { useContext } from 'react'
import { HistoryContextType } from '../contexts/history'
import { HistoryContext } from '../contexts/history'

/**
 * Hook to use history context
 */
export const useHistoryContext = (): HistoryContextType => {
  const context = useContext(HistoryContext)
  if (!context) {
    throw new Error('useHistoryContext must be used within a HistoryProvider')
  }
  return context
}
