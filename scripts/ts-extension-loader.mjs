/* eslint-disable @typescript-eslint/explicit-function-return-type */
/**
 * Node's lightweight TypeScript runner does not infer `.ts` for extensionless
 * project imports. Keep production import syntax unchanged while unit tests
 * resolve local TypeScript modules deterministically.
 */
export const resolve = async (specifier, context, nextResolve) => {
  if (specifier.startsWith('@common/')) {
    const relativePath = specifier.slice('@common/'.length)
    return {
      shortCircuit: true,
      url: new URL(`../src/common/${relativePath}.ts`, import.meta.url).href
    }
  }
  if (specifier === 'electron') {
    const electronStub = [
      'const handlers = new Map();',
      'const listeners = new Map();',
      "const clipboardState = { text: '', html: '', rtf: '' };",
      'const image = { isEmpty: () => true };',
      'export const ipcMain = {',
      '  handle(channel, listener) { handlers.set(channel, listener); },',
      '  removeHandler(channel) { handlers.delete(channel); },',
      '  on(channel, listener) {',
      '    const channelListeners = listeners.get(channel) ?? [];',
      '    channelListeners.push(listener);',
      '    listeners.set(channel, channelListeners);',
      '  },',
      '  removeListener(channel, listener) {',
      '    const channelListeners = listeners.get(channel) ?? [];',
      '    listeners.set(channel, channelListeners.filter((candidate) => candidate !== listener));',
      '  },',
      '  __handlers: handlers,',
      '  __listeners: listeners,',
      '  __reset() { handlers.clear(); listeners.clear(); }',
      '};',
      'export const clipboard = {',
      '  readText: () => clipboardState.text,',
      '  readHTML: () => clipboardState.html,',
      '  readRTF: () => clipboardState.rtf,',
      '  readImage: () => image,',
      '  writeText: (text) => { clipboardState.text = text; },',
      '  write: (contents) => {',
      '    clipboardState.text = contents.text ?? clipboardState.text;',
      '    clipboardState.html = contents.html ?? clipboardState.html;',
      '    clipboardState.rtf = contents.rtf ?? clipboardState.rtf;',
      '  }',
      '};',
      "export const app = { isPackaged: false, getPath: () => '/temporary', getAppPath: () => '/temporary', whenReady: async () => undefined, commandLine: { appendSwitch() {} } };",
      'export const BrowserWindow = class {};',
      'export const Menu = { buildFromTemplate: () => ({}), setApplicationMenu() {} };',
      'export const Tray = class {};',
      'export const nativeImage = { createFromPath: () => image };',
      "export const nativeTheme = { themeSource: 'system', shouldUseDarkColors: false };",
      "export const shell = { openExternal: async () => '' };",
      'export const screen = { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 0, height: 0 } }), getPrimaryDisplay: () => ({ workAreaSize: { width: 0, height: 0 } }) };',
      'export const globalShortcut = { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false };',
      "export const systemPreferences = { getMediaAccessStatus: () => 'not-determined', isTrustedAccessibilityClient: () => false, askForMediaAccess: async () => false };",
      'export const contextBridge = { exposeInMainWorld() {} };',
      'export const ipcRenderer = { invoke: async () => undefined, on: () => undefined, removeListener: () => undefined };',
      'export default { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, screen, shell, systemPreferences };'
    ].join('\n')
    return {
      shortCircuit: true,
      url: `data:text/javascript,${encodeURIComponent(electronStub)}`
    }
  }
  if (specifier === '@electron-toolkit/utils') {
    return {
      shortCircuit: true,
      url: 'data:text/javascript,export const is = { dev: true }'
    }
  }
  if (specifier.endsWith('/providers/LocalWhisperProvider')) {
    return {
      shortCircuit: true,
      url: 'data:text/javascript,export class LocalWhisperProvider {}'
    }
  }
  if (specifier.endsWith('/providers/OpenAiTranscriptionProvider')) {
    return {
      shortCircuit: true,
      url: 'data:text/javascript,export class OpenAiTranscriptionProvider {}'
    }
  }
  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ERR_MODULE_NOT_FOUND' &&
      specifier.startsWith('.') &&
      !specifier.endsWith('.ts')
    ) {
      return nextResolve(`${specifier}.ts`, context)
    }
    throw error
  }
}
