import { globalShortcut } from 'electron'

import type { GlobalShortcutPort } from './HotkeyService'

/** Keeps Electron's global shortcut API outside the deterministic service boundary. */
export const electronGlobalShortcutPort: GlobalShortcutPort = {
  register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
  unregister: (accelerator) => globalShortcut.unregister(accelerator)
}
