import React, { useCallback, useEffect, useState, useRef } from 'react'
import { SaywaveEditor } from '@renderer/components/functional/editor/SaywaveEditor'
import { useCopy } from '@renderer/hooks/useCopy'
import { CopyButton } from '@renderer/components/functional/CopyButton'
import { Accessibility, TriangleAlert } from 'lucide-react'

import type { DisplayTranscriptPayload } from '@common/ipcEvents'

// Utility to convert plain text to Lexical JSON (copied from overlay)
function plainTextToLexicalJSON(text: string): string {
  return JSON.stringify({
    root: {
      children: [
        {
          children: [
            {
              detail: 0,
              format: '',
              mode: 'normal',
              style: '',
              text,
              type: 'text',
              version: 1
            }
          ],
          direction: null,
          format: '',
          indent: 0,
          type: 'paragraph',
          version: 1
        }
      ],
      direction: null,
      format: '',
      indent: 0,
      type: 'root',
      version: 1
    }
  })
}

/**
 * EditorWindow: Dedicated, focusable Review window for transcripts.
 * Receives transcript via IPC and allows review, editing, and copying.
 */
const EditorWindow: React.FC = () => {
  // Editor state
  const [initialEditorContent, setInitialEditorContent] = useState<string | null>(null)
  const [editorPlainText, setEditorPlainText] = useState<string>('')
  const [editorRevision, setEditorRevision] = useState(0)
  const [showInsertOffer, setShowInsertOffer] = useState(false)
  // Set only by main, from a fixed flag; the transcript itself is never annotated,
  // because it is saved to history and inserted verbatim.
  const [transcriptIncomplete, setTranscriptIncomplete] = useState(false)

  // History tracking state
  const historyItemIdRef = useRef<string | null>(null)
  const latestTextRef = useRef<string>('')
  const latestEditorStateRef = useRef<string>('')
  const latestFormattedTextRef = useRef<string>('')
  const documentRevisionRef = useRef(0)

  // Copy button state
  const { isCopying, copySuccess, handleCopy } = useCopy()

  // Listen for transcript from main process
  useEffect(() => {
    // Listen for transcript sent from main process
    const handler = (payload: DisplayTranscriptPayload): void => {
      // A new Review can replace the current document in the same window. Flush
      // the old document first so its last keystrokes cannot be discarded.
      if (historyItemIdRef.current) {
        window.api.autosaveHistoryItem(
          historyItemIdRef.current,
          latestTextRef.current,
          latestEditorStateRef.current,
          latestFormattedTextRef.current,
          true
        )
      }

      const content = plainTextToLexicalJSON(payload.transcript)
      setInitialEditorContent(content)
      setEditorPlainText(payload.transcript)
      documentRevisionRef.current += 1
      setEditorRevision(documentRevisionRef.current)
      latestTextRef.current = payload.transcript
      latestEditorStateRef.current = content
      latestFormattedTextRef.current = payload.transcript
      setTranscriptIncomplete(payload.incomplete === true)
      const nextHistoryItemId = payload.historyItemId || null
      historyItemIdRef.current = nextHistoryItemId
      void window.api
        .getReviewInsertOffer()
        .then(({ show }) => setShowInsertOffer(show))
        .catch(() => setShowInsertOffer(false))
    }
    // @ts-ignore: preload may not be typed for this window
    const remove = window.api?.onDisplayTranscriptInEditor?.(handler)
    return () => {
      if (remove) remove()
    }
  }, [])

  // Handle text changes in the editor
  const handleEditorChange = useCallback(
    (jsonState: string, plainText: string, formattedText: string): void => {
      setEditorPlainText(plainText)
      latestTextRef.current = plainText
      latestEditorStateRef.current = jsonState
      latestFormattedTextRef.current = formattedText

      if (historyItemIdRef.current) {
        window.api.autosaveHistoryItem(
          historyItemIdRef.current,
          plainText,
          jsonState,
          formattedText
        )
      }
    },
    []
  )

  // The main process owns the debounce, so this last update remains alive even
  // after the Review renderer is destroyed. Explicitly flush on window close.
  useEffect(() => {
    const flushLatestText = (): void => {
      if (historyItemIdRef.current) {
        window.api.autosaveHistoryItem(
          historyItemIdRef.current,
          latestTextRef.current,
          latestEditorStateRef.current,
          latestFormattedTextRef.current,
          true
        )
      }
    }

    window.addEventListener('beforeunload', flushLatestText)
    return () => {
      window.removeEventListener('beforeunload', flushLatestText)
      flushLatestText()
    }
  }, [])

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-container-1">
      {/* Header Bar sized to the native traffic lights.
          The window uses titleBarStyle 'hiddenInset' with the default button position, which
          occupies a 38px band: a 16px button frame plus macOS' 11px margin above and below.
          Matching that height puts the border, title and icon buttons on the lights' centre. */}
      <div className="relative h-[38px] shrink-0 flex items-center border-b border-border-1 draggable px-3 bg-container-1">
        {/* Left spacer clearing the native stop lights, which span x=12..66 */}
        <div className="w-16 flex-shrink-0"></div>

        {/* Title (center) */}
        <span className="flex-1 text-center text-h1 font-medium text-text-icon-3 whitespace-nowrap pointer-events-none">
          Review
        </span>

        {/* Action buttons (right side) */}
        <div className="flex items-center gap-2 no-drag flex-shrink-0 relative">
          <CopyButton
            onCopy={() => handleCopy(latestFormattedTextRef.current || editorPlainText)}
            isCopying={isCopying}
            copySuccess={copySuccess}
          />
        </div>
      </div>

      {/* Editor Content Area */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-1 py-6">
        {transcriptIncomplete && (
          <div
            role="status"
            className="mx-auto mb-3 flex w-[calc(100%-32px)] max-w-3xl items-center gap-3 rounded-lg border border-border-1 bg-container-2 px-4 py-3"
          >
            <TriangleAlert className="size-5 shrink-0 text-status-warning" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-bodyR text-text-icon-4">
              Transcription stopped early, so this transcript may be cut short. Check the end before
              you use it.
            </p>
          </div>
        )}

        {showInsertOffer && (
          <div className="mx-auto mb-3 flex w-[calc(100%-32px)] max-w-3xl items-center gap-3 rounded-lg border border-border-1 bg-container-2 px-4 py-3">
            <Accessibility className="size-5 shrink-0 text-text-icon-3" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-bodyR text-text-icon-4">
              Enable Text insertion to place finished dictation directly into other apps.
            </p>
            <button
              type="button"
              className="rounded-md bg-primary-1 px-3 py-2 text-bodyR font-medium text-text-icon-1 hover:opacity-90"
              onClick={() => {
                void window.api.openPermissionRecoverySettings('accessibility')
                void window.api.dismissReviewInsertOffer()
                setShowInsertOffer(false)
              }}
            >
              Enable Insert
            </button>
            <button
              type="button"
              className="rounded-md px-2 py-2 text-bodyR text-text-icon-3 hover:bg-secondary-2"
              onClick={() => {
                void window.api.dismissReviewInsertOffer()
                setShowInsertOffer(false)
              }}
            >
              Not now
            </button>
          </div>
        )}
        <div className="relative min-h-0 w-full flex-1">
          <SaywaveEditor
            key={editorRevision}
            initialContent={initialEditorContent}
            onChange={handleEditorChange}
            className="h-full border-0 bg-transparent text-text-icon-5"
            markdownLivePreviewEnabled={true}
          />
        </div>
      </div>
    </div>
  )
}

export default EditorWindow
