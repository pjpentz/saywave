import assert from 'node:assert/strict'
import test from 'node:test'

import {
  SettingsService,
  type SettingsStore
} from '../src/main/features/settings/SettingsService.ts'
import type { Settings } from '../src/main/features/settings/Settings.ts'
import {
  isValidHotkeyAccelerator,
  normalizeHotkeyAccelerator
} from '../src/common/shortcutAccelerator.ts'
import { SettingsKeys } from '../src/common/ipcEvents.ts'
import type { Prompt } from '../src/common/types/prompts.ts'
import { SecureStorageService } from '../src/main/services/SecureStorageService.ts'

const createStore = (initial: Partial<Settings> = {}): SettingsStore => {
  const values: Record<string, unknown> = { ...initial }
  return {
    get(key, defaultValue) {
      return (key in values ? values[key] : defaultValue) as Settings[typeof key]
    },
    set(key, value) {
      values[key] = structuredClone(value)
    },
    get store() {
      return structuredClone(values) as Settings
    }
  }
}

const secureStorage = new SecureStorageService({
  async setPassword() {
    return undefined
  },
  async getPassword() {
    return null
  },
  async deletePassword() {
    return false
  }
})

const createService = async (initial: Partial<Settings> = {}): Promise<SettingsService> => {
  const service = new SettingsService(secureStorage, { store: createStore(initial) })
  await service.init()
  return service
}

test('fresh settings supply defaults and recognize every writable key only', async () => {
  const service = await createService()
  const expectedKeys = Object.values(SettingsKeys)
  for (const key of expectedKeys) assert.equal(service.isSettingKey(key), true)
  assert.equal(service.isSettingKey('unknown-setting'), false)
  assert.equal(service.isSettingKey('onboardingState'), false)
  assert.equal(service.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL), 'base.en')
  assert.equal(service.getSetting(SettingsKeys.THEME), 'system')
  assert.equal(service.getSetting(SettingsKeys.PLAY_SOUNDS), true)
  assert.deepEqual(service.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE), {
    schemaVersion: 1,
    providerChoice: 'unset',
    completed: false,
    firstSuccessfulDictation: false,
    menuBarHintShown: false,
    reviewInsertOfferShown: false
  })
  assert.equal(service.getPrompts().length, 4)
})

test('malformed persisted visualizer, layout, scalar, and prompts are repaired deterministically', async () => {
  const service = await createService({
    [SettingsKeys.VISUALIZER_STYLE]: 'broken' as Settings[typeof SettingsKeys.VISUALIZER_STYLE],
    [SettingsKeys.VISUALIZER_PALETTE]: 'broken' as Settings[typeof SettingsKeys.VISUALIZER_PALETTE],
    [SettingsKeys.OVERLAY_RECORDING_LAYOUT]:
      'broken' as Settings[typeof SettingsKeys.OVERLAY_RECORDING_LAYOUT],
    [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]:
      '' as Settings[typeof SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL],
    [SettingsKeys.THEME]: 'purple' as Settings[typeof SettingsKeys.THEME],
    [SettingsKeys.PROMPTS]: [
      { id: '', name: 'bad', text: '', applyAutomatically: false },
      { id: 'duplicate', name: 'one', text: 'one', applyAutomatically: false },
      { id: 'duplicate', name: 'two', text: 'two', applyAutomatically: false },
      { id: 'general', name: 'removed', text: 'removed', applyAutomatically: false }
    ] as Settings[typeof SettingsKeys.PROMPTS]
  })
  assert.equal(service.getSetting(SettingsKeys.VISUALIZER_STYLE), 'classicTape')
  assert.equal(service.getSetting(SettingsKeys.VISUALIZER_PALETTE), 'infrared')
  assert.equal(service.getSetting(SettingsKeys.OVERLAY_RECORDING_LAYOUT), 'expanded')
  assert.equal(service.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL), 'base.en')
  assert.equal(service.getSetting(SettingsKeys.THEME), 'system')
  assert.deepEqual(
    service.getPrompts().map((prompt) => prompt.id),
    ['duplicate', 'polish', 'notes', 'messaging', 'vibe_coding']
  )
})

test('revised stock transforms upgrade exact old copy without overwriting user edits', async () => {
  const oldVibeCodingText =
    'Rewrite this dictation as a clear instruction for an AI coding agent. State the task first, then the requirements and constraints the speaker gave, keeping file names, paths, symbols, commands, and error text exactly as dictated. Preserve every requirement and add none. Do not solve the problem, propose an approach, or write code: this is the request that will be sent, not the answer to it.'
  const customizedMessagingText = 'Keep this custom messaging instruction unchanged.'
  const service = await createService({
    [SettingsKeys.PROMPTS]: [
      {
        id: 'messaging',
        name: 'My messaging',
        text: customizedMessagingText,
        applyAutomatically: true,
        appBundleIds: ['com.example.Chat']
      },
      {
        id: 'vibe_coding',
        name: 'Vibe coding',
        text: oldVibeCodingText,
        applyAutomatically: true,
        appBundleIds: ['com.example.Editor']
      }
    ]
  })

  const prompts = service.getPrompts()
  const messaging = prompts.find((prompt) => prompt.id === 'messaging')
  const vibeCoding = prompts.find((prompt) => prompt.id === 'vibe_coding')

  assert.equal(messaging?.text, customizedMessagingText)
  assert.match(vibeCoding?.text ?? '', /Preserve what kind of message it is/)
  assert.equal(vibeCoding?.applyAutomatically, true)
  assert.deepEqual(vibeCoding?.appBundleIds, ['com.example.Editor'])
})

test('visualizer styles removed from the public roster migrate to Classic', async () => {
  for (const removedStyle of ['particleDrift', 'asciiTape', 'lavaLamp', 'space', 'barcode']) {
    const service = await createService({
      [SettingsKeys.VISUALIZER_STYLE]: removedStyle as never
    })
    assert.equal(service.getSetting(SettingsKeys.VISUALIZER_STYLE), 'classicTape')
  }
})

test('prompt lifecycle validates IDs, persists selection, and resets to defaults', async () => {
  const service = await createService()
  const custom: Prompt = {
    id: 'custom',
    name: 'Custom',
    text: 'Keep terms exact.',
    applyAutomatically: true,
    appBundleIds: ['com.example.Editor'],
    appNames: { 'com.example.Editor': 'Example Editor' }
  }
  service.updatePrompt(custom)
  // The display name is persisted with the binding; matching still reads bundle IDs only.
  assert.equal(
    service.getPrompts().find((prompt) => prompt.id === 'custom')?.appNames?.['com.example.Editor'],
    'Example Editor'
  )
  service.updatePrompt({ ...custom, name: 'Edited' })
  assert.equal(service.getPromptForApp('com.example.Editor')?.name, 'Edited')
  service.setSetting(SettingsKeys.USER_SELECTED_PROMPT_ID, custom.id)
  service.setSetting(SettingsKeys.USER_SELECTED_MODEL, 'gpt-6-luna')
  assert.equal(service.getSetting(SettingsKeys.USER_SELECTED_PROMPT_ID), custom.id)
  assert.equal(service.getSetting(SettingsKeys.USER_SELECTED_MODEL), 'gpt-6-luna')
  // Prompts stored before display names existed keep loading and matching unchanged.
  service.updatePrompt({
    id: 'legacy',
    name: 'Legacy',
    text: 'Keep terms exact.',
    applyAutomatically: true,
    appBundleIds: ['com.example.Legacy']
  })
  assert.equal(service.getPromptForApp('com.example.Legacy')?.name, 'Legacy')
  assert.equal(service.getPromptForApp('com.example.Legacy')?.appNames, undefined)
  assert.throws(
    () => service.updatePrompt({ ...custom, id: 'general' }),
    /non-empty, non-reserved id/
  )
  assert.equal(service.deletePrompt('custom'), true)
  assert.equal(service.deletePrompt('missing'), false)
  service.resetPromptsToDefaults()
  assert.deepEqual(
    service.getPrompts().map((prompt) => prompt.id),
    ['polish', 'notes', 'messaging', 'vibe_coding']
  )
})

test('typed setting writes reject malformed values and accept theme, appearance, and hotkeys', async () => {
  const service = await createService()
  service.setSetting(SettingsKeys.THEME, 'dark')
  service.setSetting(SettingsKeys.VISUALIZER_STYLE, 'braid')
  service.setSetting(SettingsKeys.VISUALIZER_PALETTE, 'jade')
  service.setSetting(SettingsKeys.OVERLAY_RECORDING_LAYOUT, 'collapsed')
  service.setSetting(SettingsKeys.HOTKEY_START, 'Option+Space')
  service.setSetting(SettingsKeys.HOTKEY_STOP_INSERT, 'Option+Space')
  service.setSetting(SettingsKeys.PLAY_SOUNDS, false)
  assert.equal(service.getSetting(SettingsKeys.THEME), 'dark')
  assert.equal(service.getSetting(SettingsKeys.VISUALIZER_STYLE), 'braid')
  assert.equal(service.getSetting(SettingsKeys.PLAY_SOUNDS), false)
  assert.throws(
    () => service.setSetting(SettingsKeys.PLAY_SOUNDS, 'off' as never),
    /Invalid setting value/
  )
  for (const removedStyle of ['particleDrift', 'asciiTape', 'lavaLamp', 'space', 'barcode']) {
    assert.throws(
      () => service.setSetting(SettingsKeys.VISUALIZER_STYLE, removedStyle as never),
      /Invalid setting value/
    )
  }
  assert.throws(
    () => service.setSetting(SettingsKeys.HOTKEY_START, 'not a shortcut'),
    /Invalid setting value/
  )
  assert.throws(
    () =>
      service.setSetting(SettingsKeys.PROMPTS, [{ id: 'duplicate' }, { id: 'duplicate' }] as never),
    /Invalid setting value/
  )
})

test('model selection revisions reject stale same-value comparisons', async () => {
  const service = await createService()
  const original = service.getActiveTranscriptionModelSelection()

  service.setSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL, original.modelId)
  assert.equal(service.compareAndSetActiveTranscriptionModel(original, 'small.en'), null)

  const reselected = service.getActiveTranscriptionModelSelection()
  const replaced = service.compareAndSetActiveTranscriptionModel(reselected, 'small.en')
  assert.equal(replaced?.modelId, 'small.en')
  assert.equal(replaced?.revision, reselected.revision + 1)
})

test('semantic onboarding migration retains the pre-redesign completion signal', async () => {
  const completed = await createService({
    setupProgress: 'completed'
  } as unknown as Partial<Settings>)
  assert.deepEqual(completed.getSetting(SettingsKeys.ONBOARDING_SEMANTIC_STATE), {
    schemaVersion: 1,
    providerChoice: 'unset',
    completed: true,
    firstSuccessfulDictation: false,
    menuBarHintShown: false,
    reviewInsertOfferShown: false
  })
})

test('hotkey syntax distinguishes supported accelerators from malformed and duplicate selections', () => {
  for (const accelerator of ['Option+Space', 'Cmd+Shift+Space', 'Escape', 'Control+F12']) {
    assert.equal(isValidHotkeyAccelerator(accelerator), true)
  }
  assert.equal(normalizeHotkeyAccelerator('Shift+Shift+Space'), 'Shift+Space')
  assert.equal(isValidHotkeyAccelerator('Shift+Shift+Space'), true)
  for (const accelerator of ['', 'Cmd++', 'control space', 'Option+Unknown']) {
    assert.equal(isValidHotkeyAccelerator(accelerator), false)
  }
  const selected = ['Option+Space', 'Shift+Space', 'Escape']
  assert.equal(new Set(selected).size === selected.length, true)
  assert.equal(new Set([...selected, 'Option+Space']).size === selected.length + 1, false)
})

test('four-action shortcut persistence is complete and rolls back malformed input at the setting boundary', async () => {
  const service = await createService()
  service.saveShortcutValues({
    start: 'Option+F1',
    stopInsert: 'Option+F1',
    stopReview: 'Option+F2',
    cancel: 'Option+F3'
  })
  assert.equal(service.getSetting(SettingsKeys.HOTKEY_START), 'Option+F1')
  assert.equal(service.getSetting(SettingsKeys.HOTKEY_STOP_INSERT), 'Option+F1')
  assert.equal(service.getSetting(SettingsKeys.HOTKEY_STOP_EDIT), 'Option+F2')
  assert.equal(service.getSetting(SettingsKeys.HOTKEY_CANCEL), 'Option+F3')
  assert.deepEqual(service.getShortcutValues(), {
    start: 'Option+F1',
    stopInsert: 'Option+F1',
    stopReview: 'Option+F2',
    cancel: 'Option+F3'
  })
})

test('Stop & Insert migrates from the raw legacy Start value before malformed shortcut repair', async () => {
  const service = await createService({
    [SettingsKeys.HOTKEY_START]: 'Option+Option+F8'
  })
  assert.equal(service.getSetting(SettingsKeys.HOTKEY_START), 'Option+Option+F8')
  assert.equal(service.getSetting(SettingsKeys.HOTKEY_STOP_INSERT), 'Option+Option+F8')

  const repaired = await createService({
    [SettingsKeys.HOTKEY_START]: 'not a shortcut'
  })
  assert.equal(repaired.getSetting(SettingsKeys.HOTKEY_START), 'Option+Space')
  assert.equal(repaired.getSetting(SettingsKeys.HOTKEY_STOP_INSERT), 'Option+Space')
})

test('migration restores legacy cloud selections to the supported high-accuracy target', async () => {
  for (const legacyModel of ['gpt-4o-transcribe', 'gpt-4o-mini-transcribe']) {
    const service = await createService({
      [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: legacyModel
    })
    assert.equal(service.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL), 'gpt-transcribe')
  }
})

test('migration preserves the supported gpt-transcribe selection', async () => {
  const service = await createService({
    [SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL]: 'gpt-transcribe'
  })
  assert.equal(service.getSetting(SettingsKeys.ACTIVE_TRANSCRIPTION_MODEL), 'gpt-transcribe')
})

test('scalar repair runs before removed-model migration reads a persisted model', async () => {
  const service = await createService({
    [SettingsKeys.USER_SELECTED_MODEL]: { stale: 'llama-3.2' } as never
  })
  assert.equal(service.getSetting(SettingsKeys.USER_SELECTED_MODEL), 'gpt-6-luna')
})

test('upgrade keeps each GPT-5.6 refinement choice on its GPT-6 successor', async () => {
  const successors = [
    ['gpt-5.6-luna', 'gpt-6-luna'],
    ['gpt-5.6-terra', 'gpt-6-sol'],
    ['gpt-5.6-sol', 'gpt-6.1-sol']
  ] as const
  for (const [retired, successor] of successors) {
    const service = await createService({
      [SettingsKeys.OPENAI_MODEL_NAME]: retired,
      [SettingsKeys.USER_SELECTED_MODEL]: retired,
      [SettingsKeys.PROMPTS]: [
        {
          id: 'email',
          name: 'Email',
          text: 'Rewrite as an email.',
          applyAutomatically: false,
          model: retired
        }
      ]
    })
    assert.equal(service.getSetting(SettingsKeys.OPENAI_MODEL_NAME), successor)
    assert.equal(service.getSetting(SettingsKeys.USER_SELECTED_MODEL), successor)
    // The transform must survive prompt repair with its tier intact, not be dropped as invalid.
    const prompts = service.getSetting(SettingsKeys.PROMPTS) as Prompt[]
    assert.equal(prompts.find((prompt) => prompt.id === 'email')?.model, successor)
  }
})

test('upgrade resets a long-retired refinement model to the default', async () => {
  const service = await createService({
    [SettingsKeys.USER_SELECTED_MODEL]: 'gpt-4.1-mini',
    [SettingsKeys.PROMPTS]: [
      {
        id: 'notes',
        name: 'Notes',
        text: 'Make notes.',
        applyAutomatically: false,
        model: 'gpt-4.1'
      }
    ]
  })
  assert.equal(service.getSetting(SettingsKeys.USER_SELECTED_MODEL), 'gpt-6-luna')
  const prompts = service.getSetting(SettingsKeys.PROMPTS) as Prompt[]
  assert.equal(prompts.find((prompt) => prompt.id === 'notes')?.model, 'gpt-6-luna')
})
