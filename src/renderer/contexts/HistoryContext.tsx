import { useState, useEffect, ReactNode, useCallback, useRef } from 'react'
import { HistoryItem } from '@common/types/history'
import { HistoryContext, HistoryContextType } from './history'
import { createHistorySelectionRequestTracker } from './historySelection'

interface HistoryProviderProps {
  children: ReactNode
}

export const HISTORY_ERROR_MESSAGE = 'History is unavailable right now. Please try again.'

/**
 * Provider component for managing global history state
 */
export const HistoryProvider = ({ children }: HistoryProviderProps): JSX.Element => {
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([])
  const [selectedItem, setSelectedItem] = useState<HistoryItem | null>(null)
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selectionTracker = useRef(createHistorySelectionRequestTracker())

  // The list contains index previews only. Fetch a document on selection so
  // History never renders a shortened preview as the stored transcription.
  const selectHistoryItem = useCallback(async (id: string): Promise<void> => {
    const requestGeneration = selectionTracker.current.begin(id)
    try {
      setError(null)
      const response = await window.api.getHistoryItem(id)
      if (!selectionTracker.current.isCurrent(requestGeneration)) return
      if (response.status === 'success' && response.data) {
        setSelectedItem(response.data)
      } else {
        setError(HISTORY_ERROR_MESSAGE)
      }
    } catch {
      if (selectionTracker.current.isCurrent(requestGeneration)) setError(HISTORY_ERROR_MESSAGE)
    }
  }, [])

  // Function to load history data
  const loadHistoryData = useCallback(async (): Promise<void> => {
    try {
      setError(null)
      const response = await window.api.getAllHistory()

      if (response.status === 'success' && response.data) {
        setHistoryItems(response.data)
        if (response.data.length > 0) {
          const [mostRecent] = [...response.data].sort((a, b) => b.timestamp - a.timestamp)
          await selectHistoryItem(mostRecent.id)
        }
      } else {
        setError(HISTORY_ERROR_MESSAGE)
      }
    } catch {
      setError(HISTORY_ERROR_MESSAGE)
    } finally {
      setIsInitialLoading(false)
    }
  }, [selectHistoryItem])

  // Load history data on mount.
  useEffect(() => {
    void loadHistoryData()
  }, [loadHistoryData])

  // Function to refresh history data
  const refreshHistory = useCallback(async (): Promise<void> => {
    try {
      setIsRefreshing(true)
      setError(null)
      const response = await window.api.getAllHistory()

      if (response.status === 'success' && response.data) {
        setHistoryItems(response.data)
        // Refresh the selected document from its entry rather than replacing
        // it with the index preview returned by getAllHistory.
        const selectedId = selectionTracker.current.latestRequestedId() ?? selectedItem?.id
        if (selectedId) {
          if (response.data.some((item) => item.id === selectedId)) {
            void selectHistoryItem(selectedId)
          } else {
            setSelectedItem(null)
          }
        }
      } else {
        setError(HISTORY_ERROR_MESSAGE)
      }
    } catch {
      setError(HISTORY_ERROR_MESSAGE)
    } finally {
      setIsRefreshing(false)
    }
  }, [selectHistoryItem, selectedItem])

  // Listen for new transcriptions
  useEffect(() => {
    const handleNewTranscription = (): void => {
      refreshHistory()
    }

    return window.api.onTranscriptionSuccess(handleNewTranscription)
  }, [refreshHistory])

  // Listen for history updates from main process
  useEffect(() => {
    const handleHistoryUpdated = (): void => {
      refreshHistory()
    }
    if (window.api.onHistoryUpdated) {
      return window.api.onHistoryUpdated(handleHistoryUpdated)
    }
    return () => {}
  }, [refreshHistory])

  // Select the most recent item when historyItems is loaded and no item is selected
  useEffect(() => {
    if (!isInitialLoading && historyItems.length > 0 && !selectedItem) {
      // The index is timestamp-sorted by main, but keep this defensive sort at
      // the renderer boundary before loading the selected document.
      const sorted = [...historyItems].sort((a, b) => b.timestamp - a.timestamp)
      void selectHistoryItem(sorted[0].id)
    }
  }, [historyItems, isInitialLoading, selectHistoryItem, selectedItem])

  // Function to delete history item
  const deleteHistoryItem = async (id: string): Promise<boolean> => {
    try {
      const response = await window.api.deleteHistoryItem(id)
      if (response.status === 'success') {
        setHistoryItems((items) => items.filter((item) => item.id !== id))
        if (selectedItem?.id === id) {
          selectionTracker.current.invalidate()
          setSelectedItem(null)
        }
        return true
      }
      setError(HISTORY_ERROR_MESSAGE)
      return false
    } catch {
      setError(HISTORY_ERROR_MESSAGE)
      return false
    }
  }

  // Function to clear all history
  const clearHistory = async (): Promise<boolean> => {
    try {
      const response = await window.api.clearHistory()
      if (response.status === 'success') {
        setHistoryItems([])
        selectionTracker.current.invalidate()
        setSelectedItem(null)
        return true
      }
      setError(HISTORY_ERROR_MESSAGE)
      return false
    } catch {
      setError(HISTORY_ERROR_MESSAGE)
      return false
    }
  }

  const value: HistoryContextType = {
    historyItems,
    selectedItem,
    setSelectedItem,
    selectHistoryItem,
    isInitialLoading,
    isRefreshing,
    error,
    refreshHistory,
    deleteHistoryItem,
    clearHistory
  }

  return <HistoryContext.Provider value={value}>{children}</HistoryContext.Provider>
}
