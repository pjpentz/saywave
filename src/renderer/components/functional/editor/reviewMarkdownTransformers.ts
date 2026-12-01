import { TRANSFORMERS, UNORDERED_LIST } from '@lexical/markdown'
import type { Transformer } from '@lexical/markdown'

// Keep Lexical's standard Markdown behavior while accepting the dash variants
// macOS can produce through text substitution or alternate keyboard layouts.
export const REVIEW_MARKDOWN_TRANSFORMERS: Array<Transformer> = [
  {
    ...UNORDERED_LIST,
    regExp: /^(\s*)[-–—*]\s/
  },
  ...TRANSFORMERS.filter((transformer) => transformer !== UNORDERED_LIST)
]
