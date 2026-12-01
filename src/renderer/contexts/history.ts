import { createContext } from 'react'
import { HistoryItem } from '@common/types/history'

export interface HistoryContextType {
  historyItems: HistoryItem[]
  selectedItem: HistoryItem | null
  setSelectedItem: (item: HistoryItem | null) => void
  selectHistoryItem: (id: string) => Promise<void>
  isInitialLoading: boolean
  isRefreshing: boolean
  error: string | null
  refreshHistory: () => Promise<void>
  deleteHistoryItem: (id: string) => Promise<boolean>
  clearHistory: () => Promise<boolean>
}

export const HistoryContext = createContext<HistoryContextType | null>(null)
