import { createContext, useEffect, useRef, useState, ReactNode, useCallback } from 'react'
import { fallbackAppNameFromBundleId, promptWithResolvedAppNames } from '../../common/types/prompts'
import type { Prompt } from '../../common/types/prompts'

// Global app cache interface
interface AppInfo {
  bundleId: string
  appName: string
  iconPath?: string
}

interface AppCache {
  apps: AppInfo[]
  isLoaded: boolean
  isLoading: boolean
  appNameMap: Map<string, string>
}

interface PromptsContextType {
  prompts: Prompt[]
  loading: boolean
  error: string | null
  refresh: () => void
  savePrompt: (prompt: Prompt) => Promise<void>
  togglePromptAuto: (id: string, on: boolean) => Promise<void>
  /**
   * Delete a prompt by id. Refreshes prompts on success.
   */
  deletePrompt: (id: string) => Promise<void>
  /**
   * Reset all prompts to defaults
   */
  resetPromptsToDefaults: () => Promise<void>
  // App cache functionality
  appCache: AppCache
  loadAppsInBackground: () => void
  getAppName: (bundleId: string) => string
}

const PromptsContext = createContext<PromptsContextType | undefined>(undefined)

export type { PromptsContextType }
export { PromptsContext }

// Global app cache that persists across component remounts
// eslint-disable-next-line prefer-const
let globalAppCache: AppCache = {
  apps: [],
  isLoaded: false,
  isLoading: false,
  appNameMap: new Map()
}

export const PromptsProvider = ({ children }: { children: ReactNode }): JSX.Element => {
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [appCache, setAppCache] = useState<AppCache>(globalAppCache)
  // A user save and the name backfill both write whole prompts; never let them overlap.
  const saveInFlightRef = useRef(0)
  const backfillStartedRef = useRef(false)
  // Latest prompt state for the backfill's async loop, which must never write from a stale capture.
  const promptsRef = useRef<Prompt[]>([])

  const fetchPrompts = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const res = await window.api.getPrompts()
      if (res.status === 'success' && Array.isArray(res.data)) {
        setPrompts(res.data as Prompt[])
      } else {
        setError('Failed to load prompts')
      }
    } catch {
      setError('Failed to load prompts')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchPrompts()
  }, [fetchPrompts])

  const savePrompt = useCallback(async (prompt: Prompt): Promise<void> => {
    saveInFlightRef.current += 1
    try {
      const res = await window.api.savePrompt(prompt)
      if (res.status !== 'success') {
        throw new Error(res.message || res.errorDetails || 'Failed to save prompt.')
      }

      // Update local state only after persistence has been confirmed.
      setPrompts((prevPrompts) => {
        const existingIndex = prevPrompts.findIndex((p) => p.id === prompt.id)
        if (existingIndex >= 0) {
          // Update existing prompt
          const newPrompts = [...prevPrompts]
          newPrompts[existingIndex] = prompt
          return newPrompts
        } else {
          // Add new prompt
          return [...prevPrompts, prompt]
        }
      })
    } finally {
      saveInFlightRef.current -= 1
    }
  }, [])

  const togglePromptAuto = async (id: string, on: boolean): Promise<void> => {
    await window.api.togglePromptAuto(id, on)

    // Update local state directly instead of refetching to prevent flicker
    setPrompts((prevPrompts) =>
      prevPrompts.map((prompt) =>
        prompt.id === id ? { ...prompt, applyAutomatically: on } : prompt
      )
    )
  }

  /**
   * Delete a prompt by id. Refreshes prompts on success, sets error on failure.
   */
  const deletePrompt = async (id: string): Promise<void> => {
    setError(null)
    try {
      const res = await window.api.deletePrompt(id)
      if (res.status === 'success') {
        // Update local state directly instead of refetching to prevent flicker
        setPrompts((prevPrompts) => prevPrompts.filter((prompt) => prompt.id !== id))
      } else {
        setError(res.message || 'Failed to delete prompt.')
        throw new Error(res.message || 'Failed to delete prompt.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete prompt.')
      throw err
    }
  }

  /**
   * Reset all prompts to defaults. Refreshes prompts on success.
   */
  const resetPromptsToDefaults = async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const res = await window.api.resetPromptsToDefaults()
      if (res.status === 'success') {
        await fetchPrompts()
      } else {
        setError(res.message || 'Failed to reset prompts.')
        setLoading(false)
        throw new Error(res.message || 'Failed to reset prompts.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset prompts.')
      setLoading(false)
      throw err
    }
  }

  // Background app loading function
  const loadAppsInBackground = useCallback(async (): Promise<void> => {
    if (globalAppCache.isLoaded || globalAppCache.isLoading) return

    globalAppCache.isLoading = true
    setAppCache({ ...globalAppCache })

    try {
      // Installed-app discovery avoids macOS Automation permission. The prompt editor only needs
      // bundle IDs and display names, so enumerating running processes is unnecessary.
      const allApps = await window.api.getAllInstalledApps()
      allApps.forEach((app) => {
        globalAppCache.appNameMap.set(app.bundleId, app.appName)
      })

      globalAppCache.apps = allApps
      globalAppCache.isLoaded = true
      globalAppCache.isLoading = false

      // Update state to trigger re-renders
      setAppCache({ ...globalAppCache })
    } catch {
      console.error('Failed to load apps in background')
      globalAppCache.isLoading = false
      setAppCache({ ...globalAppCache })
    }
  }, [])

  // Enumeration cache first, bundle-ID fragment only when the sweep has not resolved the app.
  const getAppName = useCallback(
    (bundleId: string): string =>
      globalAppCache.appNameMap.get(bundleId) ?? fallbackAppNameFromBundleId(bundleId),
    []
  )

  // Start background loading when context mounts
  useEffect(() => {
    loadAppsInBackground()
  }, [loadAppsInBackground])

  useEffect(() => {
    promptsRef.current = prompts
  }, [prompts])

  // One-time repair for bindings stored before display names were kept with them. After this the
  // prompts screen labels every binding without waiting on the enumeration again.
  useEffect(() => {
    if (!appCache.isLoaded || backfillStartedRef.current || saveInFlightRef.current > 0) return

    const idsNeedingNames = prompts
      .filter(
        (prompt) =>
          promptWithResolvedAppNames(prompt, (id) => globalAppCache.appNameMap.get(id)) !==
          undefined
      )
      .map((prompt) => prompt.id)
    if (idsNeedingNames.length === 0) return

    backfillStartedRef.current = true
    void (async () => {
      for (const promptId of idsNeedingNames) {
        // The user always wins: a save that raced in stops the backfill (next launch retries),
        // and each write is recomputed from the prompt as it exists NOW — a snapshot captured
        // before an edit, delete, or reset would resurrect state the user just replaced.
        if (saveInFlightRef.current > 0) return
        const current = promptsRef.current.find((prompt) => prompt.id === promptId)
        if (!current) continue
        const repaired = promptWithResolvedAppNames(current, (id) =>
          globalAppCache.appNameMap.get(id)
        )
        if (!repaired) continue
        try {
          await savePrompt(repaired)
        } catch {
          // A binding keeps rendering from the cache this session; the next launch retries.
          console.error('Failed to store app names for a prompt')
        }
      }
    })()
  }, [appCache.isLoaded, prompts, savePrompt])

  return (
    <PromptsContext.Provider
      value={{
        prompts,
        loading,
        error,
        refresh: fetchPrompts,
        savePrompt,
        togglePromptAuto,
        deletePrompt,
        resetPromptsToDefaults,
        appCache,
        loadAppsInBackground,
        getAppName
      }}
    >
      {children}
    </PromptsContext.Provider>
  )
}
