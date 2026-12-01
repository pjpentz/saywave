import electron from 'electron'

import {
  ClipboardExternalInsertAdapter,
  FixtureExternalInsertAdapter,
  type ClipboardPort,
  type ExternalInsertAdapter,
  type PasteKeyboard,
  type TextKeyboard
} from './ExternalInsertAdapter'

const { clipboard } = electron
type ElectronClipboardSnapshot = Parameters<typeof clipboard.write>[0]

class ElectronClipboardPort implements ClipboardPort<ElectronClipboardSnapshot> {
  public capture(): ElectronClipboardSnapshot | null {
    const snapshot: ElectronClipboardSnapshot = {}
    const text = clipboard.readText()
    const html = clipboard.readHTML()
    const rtf = clipboard.readRTF()
    const image = clipboard.readImage()
    if (text.length > 0) snapshot.text = text
    if (html.length > 0) snapshot.html = html
    if (rtf.length > 0) snapshot.rtf = rtf
    if (!image.isEmpty()) snapshot.image = image
    return Object.keys(snapshot).length > 0 ? snapshot : null
  }

  public writeText(text: string): void {
    clipboard.writeText(text)
  }

  public readText(): string {
    return clipboard.readText()
  }

  public restore(snapshot: ElectronClipboardSnapshot): void {
    clipboard.write(snapshot)
  }

  public clear(): void {
    clipboard.clear()
  }
}

type Robot = typeof import('robotjs')

class RobotPasteKeyboard implements PasteKeyboard {
  private robot: Robot | null = null

  // Loading robotjs can initialize macOS input automation. Defer it until the user has chosen
  // Auto-Insert so merely launching Saywave never requests Accessibility access. Loading happens
  // in prepare() so the caller's last target check runs after it, right before the keystroke.
  public async prepare(): Promise<void> {
    if (this.robot) return
    const { default: robot } = await import('robotjs')
    this.robot = robot
  }

  public async paste(modifier: 'command' | 'control'): Promise<void> {
    await this.prepare()
    this.robot!.keyTap('v', [modifier])
  }
}

class RobotTextKeyboard implements TextKeyboard {
  public async typeText(text: string): Promise<void> {
    const { default: robot } = await import('robotjs')
    robot.typeString(text)
  }
}

export const createProductionExternalInsertAdapter = (): ExternalInsertAdapter =>
  new ClipboardExternalInsertAdapter(new ElectronClipboardPort(), new RobotPasteKeyboard())

export const createFixtureExternalInsertAdapter = (expectedText: string): ExternalInsertAdapter =>
  new FixtureExternalInsertAdapter(expectedText, new RobotTextKeyboard())
