import { FC, useCallback, useMemo } from 'react'
import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin'
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin'
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin'
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary'
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin'
import { TabIndentationPlugin } from '@lexical/react/LexicalTabIndentationPlugin'
import { EditorState, $getRoot, $createParagraphNode } from 'lexical'
import { $convertToMarkdownString } from '@lexical/markdown'
import { ListPlugin } from '@lexical/react/LexicalListPlugin'
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin'
import { ListItemNode, ListNode } from '@lexical/list'
import { HeadingNode, QuoteNode } from '@lexical/rich-text'
import { CodeNode, CodeHighlightNode } from '@lexical/code'
import { AutoLinkNode, LinkNode } from '@lexical/link'
import SelectionToolbar from './SelectionToolbar'
import { REVIEW_MARKDOWN_TRANSFORMERS } from './reviewMarkdownTransformers'

// Import Lexical theme CSS (optional, but good practice)
// import { InitialConfigType } from '@lexical/react/LexicalComposer'; // Use if needed for stronger typing

// Define a default empty state JSON string (valid Lexical state)
const EMPTY_EDITOR_STATE =
  '{"root":{"children":[{"children":[],"direction":null,"format":"","indent":0,"type":"paragraph","version":1}],"direction":null,"format":"","indent":0,"type":"root","version":1}}'

interface SaywaveEditorProps {
  /** Initial content as a serialized editor state JSON string */
  initialContent?: string | null
  /** Callback when editor content changes, providing both JSON state and plain text */
  onChange?: (editorStateJSON: string, plainText: string, formattedText: string) => void
  /** Optional class name for additional styling */
  className?: string
  /** Whether to enable live Markdown preview shortcuts */
  markdownLivePreviewEnabled?: boolean
  /** Optional toolbar component to render inside LexicalComposer */
  toolbar?: React.ReactNode
  /** Render the document without allowing edits. */
  editable?: boolean
  /** Fill and scroll within the parent, or grow naturally with the document. */
  fillHeight?: boolean
}

/**
 * Saywave's main editor component using Lexical
 * Supports rich text editing with Markdown shortcuts
 */
export const SaywaveEditor: FC<SaywaveEditorProps> = ({
  initialContent,
  onChange,
  className = '',
  markdownLivePreviewEnabled = true,
  toolbar,
  editable = true,
  fillHeight = true
}): JSX.Element => {
  const parsedInitialState = useMemo(() => {
    if (!initialContent) return EMPTY_EDITOR_STATE

    try {
      // Validate if it's valid JSON before passing
      JSON.parse(initialContent)
      return initialContent
    } catch {
      console.error('Invalid initialContent JSON provided to editor')
      // Fallback to empty state if parsing fails
      return EMPTY_EDITOR_STATE
    }
  }, [initialContent])

  const initialConfig = {
    namespace: 'SaywaveEditor',
    editable,
    editorState: parsedInitialState
      ? parsedInitialState
      : (): void => {
          const root = $getRoot()
          if (root.isEmpty()) {
            root.append($createParagraphNode())
          }
        },
    nodes: [
      HeadingNode,
      QuoteNode,
      CodeNode,
      CodeHighlightNode,
      ListNode,
      ListItemNode,
      AutoLinkNode,
      LinkNode
    ],
    onError: (): void => {
      console.error('Editor error')
    },
    // Add basic theme styling for Markdown elements
    theme: {
      heading: {
        h1: 'text-3xl font-bold my-4',
        h2: 'text-2xl font-semibold my-3',
        h3: 'text-xl font-semibold my-2',
        h4: 'text-lg font-semibold my-1',
        h5: 'text-base font-semibold',
        h6: 'text-sm font-semibold'
      },
      list: {
        ul: 'list-disc ml-6 my-2',
        ol: 'list-decimal ml-6 my-2',
        listitem: 'my-1',
        nested: {
          // Lexical uses a list item as a structural wrapper around nested lists.
          // That wrapper must not draw a marker of its own.
          listitem: 'list-none'
        }
      },
      quote: 'border-l-4 border-border-3 pl-4 italic my-2 text-text-icon-4',
      code: 'bg-secondary-1 text-text-icon-5 px-1 py-0.5 rounded text-bodyS font-mono',
      text: {
        bold: 'font-medium',
        italic: 'italic',
        underline: 'underline',
        strikethrough: 'line-through',
        code: 'bg-secondary-1 text-text-icon-5 px-1 py-0.5 rounded text-bodyS font-mono'
      },
      link: 'text-primary-1 underline hover:text-primary-2'
    }
  }

  const handleChange = useCallback(
    (editorState: EditorState): void => {
      if (!onChange) return

      editorState.read(() => {
        const editorStateJSON = JSON.stringify(editorState.toJSON())
        const plainText = $getRoot().getTextContent()
        const formattedText = $convertToMarkdownString(REVIEW_MARKDOWN_TRANSFORMERS)
        const isEmpty = editorState.isEmpty()
        const finalJsonState = isEmpty ? EMPTY_EDITOR_STATE : editorStateJSON

        // Undoing back to the initially loaded state is still a real user edit
        // that autosave must persist.
        onChange(finalJsonState, plainText, formattedText)
      })
    },
    [onChange]
  )

  return (
    <LexicalComposer initialConfig={initialConfig}>
      {/* Render optional toolbar */}
      {toolbar}
      <div
        data-testid="review-editor-scroll"
        style={{ scrollbarGutter: 'stable both-edges' }}
        className={`relative min-h-0 w-full rounded-md border border-border-2 bg-container-1 text-bodyR font-regular ring-offset-background ${
          fillHeight ? 'h-full overflow-y-auto overscroll-contain' : 'overflow-visible'
        } ${className}`}
      >
        <RichTextPlugin
          contentEditable={
            <ContentEditable
              aria-label="Review text"
              aria-readonly={!editable}
              className={`mx-auto w-full max-w-3xl px-3 py-2 outline-none text-text-icon-5 ${
                fillHeight ? 'min-h-full' : ''
              }`}
            />
          }
          placeholder={
            <div className="pointer-events-none absolute left-1/2 top-0 w-full max-w-3xl -translate-x-1/2 select-none px-3 py-2 text-bodyR font-regular text-text-icon-3">
              Start typing...
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
        {editable && <HistoryPlugin />}
        <ListPlugin />
        {editable && <TabIndentationPlugin maxIndent={8} />}
        <LinkPlugin />
        {editable && markdownLivePreviewEnabled && (
          <MarkdownShortcutPlugin transformers={REVIEW_MARKDOWN_TRANSFORMERS} />
        )}
        <OnChangePlugin ignoreSelectionChange onChange={handleChange} />
      </div>
      {/* Selection-based floating toolbar - now inside LexicalComposer */}
      {editable && <SelectionToolbar />}
    </LexicalComposer>
  )
}
