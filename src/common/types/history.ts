/**
 * Core domain types for Saywave
 */

/**
 * Represents a single history item for a transcription
 */
export interface HistoryItem {
  id: string
  text: string
  timestamp: number
  source?: 'overlay' | 'transcription'
  // New fields for tracking edits
  originalText?: string // Store the original transcription
  lastEditedAt?: number // Timestamp of last edit
  editCount?: number // Number of times the text has been edited
  /** Serialized Lexical document used to reproduce Review formatting in History. */
  editorState?: string
  /** Markdown representation used when copying formatted text from History. */
  formattedText?: string
}
