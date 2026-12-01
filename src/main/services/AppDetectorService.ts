import { execFile } from 'child_process'
import { promisify } from 'util'
import {
  isBoundedString,
  MAX_APP_NAME_LENGTH,
  MAX_BUNDLE_ID_LENGTH
} from '../../common/rendererPayloadValidation'

/**
 * Discovers installed application metadata for prompt configuration.
 */
export interface ActiveAppInfo {
  bundleId: string
  appName: string
  iconPath?: string
}

export interface AppDetectionCommandRunner {
  run(executable: string, args: string[]): Promise<{ stdout: string }>
}

const systemCommandRunner: AppDetectionCommandRunner = {
  run: async (executable, args) => promisify(execFile)(executable, args)
}

const DEFAULT_APP_DIRECTORIES = ['/Applications', '/System/Applications']
export const MAX_INSTALLED_APPLICATIONS = 512

// NSWorkspace reports the frontmost application's bundle metadata without inspecting its AX
// hierarchy. Keep this script data-only: it never targets or automates another application.
export const FRONTMOST_APPLICATION_JXA = [
  "ObjC.import('AppKit')",
  'const frontmost = $.NSWorkspace.sharedWorkspace.frontmostApplication',
  'JSON.stringify({',
  '  bundleId: ObjC.unwrap(frontmost.bundleIdentifier),',
  '  appName: ObjC.unwrap(frontmost.localizedName)',
  '})'
].join('\n')

export class AppDetectorService {
  public constructor(
    private readonly commandRunner: AppDetectionCommandRunner = systemCommandRunner,
    private readonly appDirectories: string[] = [
      ...DEFAULT_APP_DIRECTORIES,
      `${process.env.HOME ?? ''}/Applications`
    ]
  ) {}

  /** Returns the frontmost app metadata without invoking Accessibility APIs. */
  async getActiveApp(): Promise<ActiveAppInfo | null> {
    try {
      const { stdout } = await this.commandRunner.run('osascript', [
        '-l',
        'JavaScript',
        '-e',
        FRONTMOST_APPLICATION_JXA
      ])
      const candidate: unknown = JSON.parse(stdout)
      if (!isActiveAppInfo(candidate)) return null
      return candidate
    } catch {
      console.warn('[AppDetectorService] Frontmost app lookup unavailable; continuing without it')
      return null
    }
  }

  /**
   * Returns all installed .app bundles in /Applications and ~/Applications (macOS only)
   */
  async getAllInstalledApps(): Promise<ActiveAppInfo[]> {
    const apps: ActiveAppInfo[] = []
    const seenBundleIds = new Set<string>()
    for (const dir of this.appDirectories) {
      try {
        const { stdout } = await this.commandRunner.run('find', [
          dir,
          '-type',
          'd',
          '-name',
          '*.app',
          '-prune'
        ])
        const appPaths = stdout.split('\n').filter(Boolean)
        for (const appPath of appPaths) {
          try {
            // Get bundleId and appName using mdls
            const { stdout: mdlsOut } = await this.commandRunner.run('mdls', [
              '-name',
              'kMDItemCFBundleIdentifier',
              '-name',
              'kMDItemDisplayName',
              appPath
            ])
            const bundleIdMatch = mdlsOut.match(/kMDItemCFBundleIdentifier = "([^"]+)"/)
            const appNameMatch = mdlsOut.match(/kMDItemDisplayName = "([^"]+)"/)
            const bundleId = bundleIdMatch?.[1]
            const appName =
              appNameMatch?.[1] ||
              appPath
                .split('/')
                .pop()
                ?.replace(/\.app$/, '')
            const candidate = { bundleId, appName }
            if (
              isActiveAppInfo(candidate) &&
              !seenBundleIds.has(candidate.bundleId) &&
              apps.length < MAX_INSTALLED_APPLICATIONS
            ) {
              apps.push(candidate)
              seenBundleIds.add(candidate.bundleId)
            }
          } catch {
            // Ignore errors for individual apps
          }
        }
      } catch {
        // Ignore errors for missing dirs
      }
    }
    return apps
  }
}

const isActiveAppInfo = (value: unknown): value is ActiveAppInfo =>
  typeof value === 'object' &&
  value !== null &&
  isPrintableString((value as ActiveAppInfo).bundleId, MAX_BUNDLE_ID_LENGTH) &&
  isPrintableString((value as ActiveAppInfo).appName, MAX_APP_NAME_LENGTH)

const isPrintableString = (value: unknown, maxLength: number): value is string =>
  isBoundedString(value, maxLength) && value.length > 0 && !/\p{C}/u.test(value)
