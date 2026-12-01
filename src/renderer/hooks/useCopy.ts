import { useState } from 'react'

interface UseCopyResult {
  isCopying: boolean
  copySuccess: boolean
  handleCopy: (text: string) => Promise<void>
}

/**
 * Generic hook for managing copy functionality and state
 * Handles copying text to clipboard and managing copy feedback states
 * @returns {UseCopyResult} Object containing copy states and handler
 */
export const useCopy = (): UseCopyResult => {
  const [isCopying, setIsCopying] = useState(false)
  const [copySuccess, setCopySuccess] = useState(false)

  // Function to handle copy click
  const handleCopy = async (text: string): Promise<void> => {
    if (!text) return

    setIsCopying(true)
    setCopySuccess(false)
    try {
      await navigator.clipboard.writeText(text)
      setCopySuccess(true)
    } catch {
      console.error('Copy failed')
    } finally {
      setTimeout(() => setIsCopying(false), 1000)
    }
  }

  return {
    isCopying,
    copySuccess,
    handleCopy
  }
}
