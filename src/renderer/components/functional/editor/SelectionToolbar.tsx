import React, { useState, useRef, useEffect, useCallback } from 'react'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { Bold, Italic, Link, List, Check, X } from 'lucide-react'
import {
  $getSelection,
  $isRangeSelection,
  FORMAT_TEXT_COMMAND,
  SELECTION_CHANGE_COMMAND,
  COMMAND_PRIORITY_LOW
} from 'lexical'
import { INSERT_UNORDERED_LIST_COMMAND } from '@lexical/list'
import { TOGGLE_LINK_COMMAND } from '@lexical/link'
import IconButton from '@renderer/components/ui/IconButton'

/**
 * SelectionToolbar appears as a floating popover when text is selected.
 * Provides formatting buttons: Bold, Italic, Link, List.
 */
const SelectionToolbar: React.FC = () => {
  const [editor] = useLexicalComposerContext()
  const [isVisible, setIsVisible] = useState(false)
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const [isLinkInputVisible, setIsLinkInputVisible] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')
  const toolbarRef = useRef<HTMLDivElement>(null)
  const linkInputRef = useRef<HTMLInputElement>(null)
  const updateTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  // Focus input when it becomes visible
  useEffect(() => {
    if (isLinkInputVisible) {
      linkInputRef.current?.focus()
    }
  }, [isLinkInputVisible])

  // Hide toolbar and reset states
  const hideToolbar = useCallback(() => {
    setIsVisible(false)
    setIsLinkInputVisible(false)
    setLinkUrl('')
  }, [])

  // Update toolbar position and visibility
  const updateToolbar = useCallback(() => {
    // Clear any pending updates
    if (updateTimeoutRef.current) {
      clearTimeout(updateTimeoutRef.current)
    }

    // Small delay to ensure DOM selection is updated
    updateTimeoutRef.current = setTimeout(() => {
      editor.getEditorState().read(() => {
        const selection = $getSelection()

        if ($isRangeSelection(selection) && !selection.isCollapsed()) {
          // Text is selected - show toolbar
          const domSelection = window.getSelection()
          if (domSelection && domSelection.rangeCount > 0) {
            const range = domSelection.getRangeAt(0)
            const rect = range.getBoundingClientRect()

            // Only show if the selection has actual width (not just a cursor)
            if (rect.width > 0) {
              // Position toolbar above the selection
              const toolbarWidth = 280 // Approximate toolbar width
              const toolbarHeight = 40 // Approximate toolbar height

              // EditorWindow header is 38px tall (native traffic lights + margins).
              // Ensure toolbar doesn't overlap the draggable header band.
              const HEADER_HEIGHT = 38
              const HEADER_SAFE_MARGIN = 4
              const SAFE_TOP = HEADER_HEIGHT + HEADER_SAFE_MARGIN // 42px minimum
              const VERTICAL_OFFSET = 10

              const x = Math.max(10, rect.left + rect.width / 2 - toolbarWidth / 2)

              // Try to position above the selection first
              const positionAbove = rect.top - toolbarHeight - VERTICAL_OFFSET

              let y: number
              if (positionAbove >= SAFE_TOP) {
                // Enough room above without overlapping header
                y = positionAbove
              } else {
                // Not enough room above - try positioning below the selection
                const positionBelow = rect.bottom + VERTICAL_OFFSET
                const toolbarBottomIfBelow = positionBelow + toolbarHeight

                if (toolbarBottomIfBelow <= window.innerHeight) {
                  // Below fits in viewport
                  y = positionBelow
                } else {
                  // Below would overflow - fall back to best available (above, clamped to safe top)
                  y = Math.max(SAFE_TOP, positionAbove)
                }
              }

              setPosition({ x, y })
              setIsVisible(true)
              return
            }
          }
        }

        // No valid selection - hide toolbar
        hideToolbar()
      })
    }, 50) // Small delay to handle double-click and other selection events
  }, [editor, hideToolbar])

  // Listen for selection changes to show/hide toolbar
  useEffect(() => {
    // Register selection change listener
    const removeListener = editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      () => {
        updateToolbar()
        return false
      },
      COMMAND_PRIORITY_LOW
    )

    return () => {
      removeListener()
      if (updateTimeoutRef.current) {
        clearTimeout(updateTimeoutRef.current)
      }
    }
  }, [editor, updateToolbar])

  // Listen for clicks outside the toolbar to hide it
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent): void => {
      // Don't hide if clicking on the toolbar itself
      if (toolbarRef.current && toolbarRef.current.contains(event.target as Node)) {
        return
      }

      // Check if there's still a valid text selection after the click
      setTimeout(() => {
        const selection = window.getSelection()
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
          hideToolbar()
        }
      }, 10)
    }

    if (isVisible) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => {
        document.removeEventListener('mousedown', handleClickOutside)
      }
    }

    // Return undefined when not visible
    return undefined
  }, [isVisible, hideToolbar])

  // Listen for window resize to reposition toolbar
  useEffect(() => {
    const handleResize = (): void => {
      if (isVisible) {
        updateToolbar()
      }
    }

    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
    }
  }, [isVisible, updateToolbar])

  // Handlers for formatting commands
  const handleBold = (): void => {
    editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold')
  }

  const handleItalic = (): void => {
    editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic')
  }

  const handleList = (): void => {
    editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined)
  }

  // Toggle link input visibility
  const handleLinkButtonClick = (): void => {
    if (!isLinkInputVisible) {
      setIsLinkInputVisible(true)
    } else {
      handleCancelLink()
    }
  }

  // Submit link URL
  const handleSaveLink = (): void => {
    if (linkUrl && (linkUrl.startsWith('http://') || linkUrl.startsWith('https://'))) {
      editor.dispatchCommand(TOGGLE_LINK_COMMAND, linkUrl)
    }
    setIsLinkInputVisible(false)
    setLinkUrl('')
  }

  // Cancel link input
  const handleCancelLink = (): void => {
    setIsLinkInputVisible(false)
    setLinkUrl('')
  }

  // Handle key presses in link input
  const handleLinkInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      handleSaveLink()
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      handleCancelLink()
    }
  }

  if (!isVisible) {
    return null
  }

  return (
    <div
      ref={toolbarRef}
      className="fixed z-50 bg-container-1 border border-border-2 rounded-lg shadow-lg p-1"
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`
      }}
    >
      {/* Main Toolbar Buttons */}
      <div className="flex items-center space-x-1">
        <IconButton aria-label="Bold" onClick={handleBold} className="w-8 h-8 hover:bg-secondary-1">
          <Bold size={16} />
        </IconButton>
        <IconButton
          aria-label="Italic"
          onClick={handleItalic}
          className="w-8 h-8 hover:bg-secondary-1"
        >
          <Italic size={16} />
        </IconButton>
        <IconButton
          aria-label="Link"
          onClick={handleLinkButtonClick}
          className="w-8 h-8 hover:bg-secondary-1"
        >
          <Link size={16} />
        </IconButton>
        <IconButton aria-label="List" onClick={handleList} className="w-8 h-8 hover:bg-secondary-1">
          <List size={16} />
        </IconButton>
      </div>

      {/* Inline Link Input Form */}
      {isLinkInputVisible && (
        <div className="flex items-center space-x-1 mt-2 p-2 bg-secondary-1 rounded border border-border-2">
          <input
            ref={linkInputRef}
            type="text"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={handleLinkInputKeyDown}
            placeholder="https://example.com"
            className="flex-grow px-2 py-1 bg-container-1 border border-border-2 rounded focus:outline-none focus:ring-1 focus:ring-primary-1 text-bodyS font-regular text-text-icon-5 placeholder:text-text-icon-3 min-w-[200px]"
          />
          <IconButton
            aria-label="Save Link"
            onClick={handleSaveLink}
            className="w-6 h-6 hover:bg-primary-2"
          >
            <Check size={14} className="text-primary-1" />
          </IconButton>
          <IconButton
            aria-label="Cancel Link"
            onClick={handleCancelLink}
            className="h-6 w-6 hover:bg-status-error/20"
          >
            <X size={14} className="text-status-error" />
          </IconButton>
        </div>
      )}
    </div>
  )
}

export default SelectionToolbar
