import type { Prompt } from '@common/types/prompts'

/**
 * Default transforms. All have applyAutomatically: false and no app assignment by default.
 * Ids are stable: a persisted active-prompt selection must keep resolving across releases.
 * Each text is an instruction about the dictated transcript; the provider's shared system
 * instruction is what keeps the model rewriting the text instead of replying to it.
 */
export const DEFAULT_PROMPTS: Prompt[] = [
  {
    id: 'polish',
    name: 'Polish',
    text: "Repair this dictation so it reads as clean writing while staying the speaker's own. Remove false starts, filler words, doubled and repeated words, and verbal tics. Split run-on sentences and fix punctuation, capitalization, and obvious transcription slips. Keep the speaker's vocabulary, register, and length. Do not raise the register, add flourish, summarize, or restructure an argument the speaker did not make.",
    applyAutomatically: false,
    appBundleIds: [] // Default empty, user must assign
  },
  {
    id: 'notes',
    name: 'Notes',
    text: "Rewrite this dictation as notes: short, self-contained points in the speaker's own words. Use one bullet per point, or numbered steps when the speaker described a sequence. Keep every point the speaker made and add none. Drop filler and false starts, and keep names, numbers, and terms exactly as dictated. Do not add a title, a summary, or a closing line.",
    applyAutomatically: false,
    appBundleIds: []
  },
  {
    id: 'messaging',
    name: 'Messaging',
    text: "Lightly edit this dictation into a message someone could send in a chat app such as Slack or iMessage. Preserve the speaker's intent, tone, and natural structure: keep questions as questions, feedback as feedback, and separate points separate only when useful. Remove filler and false starts, fix obvious transcription slips, and make awkward phrasing readable without making it more formal or polished than the speaker intended. Keep all names, details, requests, and questions exact. Do not add information, a greeting, a sign-off, emojis, or warmth the speaker did not express, and do not force headings or bullets.",
    applyAutomatically: false,
    appBundleIds: []
  },
  {
    id: 'vibe_coding',
    name: 'Vibe coding',
    text: 'Lightly edit this dictation for use while building a software product with an AI coding or design agent. Preserve what kind of message it is: keep questions as questions, feedback as feedback, exploratory ideas exploratory, and plans or requests in the form the speaker intended. Remove filler and false starts, fix obvious transcription slips, and clarify awkward phrasing without expanding the scope or turning the text into a formal specification. Keep technical terms, file names, paths, symbols, commands, and error text exact. Do not add or infer requirements, answer the content, propose a solution, or impose headings, sections, bullets, acceptance criteria, or a task template unless the speaker explicitly dictated that structure.',
    applyAutomatically: false,
    appBundleIds: []
  }
]

/** Exact previous defaults, used to upgrade shipped copy without overwriting a user's edits. */
export const PREVIOUS_DEFAULT_PROMPT_TEXT: Partial<Record<Prompt['id'], string>> = {
  messaging:
    "Rewrite this dictation as a message to send in a chat app such as Slack or iMessage. Keep it conversational, direct, and in the speaker's own voice, and tighten it by dropping filler and false starts. Keep the speaker's meaning, requests, and questions intact and keep names and details exact. Do not add a greeting, a sign-off, or warmth the speaker did not express.",
  vibe_coding:
    'Rewrite this dictation as a clear instruction for an AI coding agent. State the task first, then the requirements and constraints the speaker gave, keeping file names, paths, symbols, commands, and error text exactly as dictated. Preserve every requirement and add none. Do not solve the problem, propose an approach, or write code: this is the request that will be sent, not the answer to it.'
}
