import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AppDetectorService,
  FRONTMOST_APPLICATION_JXA,
  MAX_INSTALLED_APPLICATIONS,
  type AppDetectionCommandRunner
} from '../src/main/services/AppDetectorService.ts'

const hostilePath = "/Applications/O'Reilly; $(not-run) 日本語.app"

test('frontmost-app lookup uses NSWorkspace through injected argv without Accessibility automation', async () => {
  const calls: Array<{ executable: string; args: string[] }> = []
  const runner: AppDetectionCommandRunner = {
    run: async (executable, args) => {
      calls.push({ executable, args })
      return { stdout: '{"bundleId":"com.example.Writer","appName":"Writer"}' }
    }
  }
  const service = new AppDetectorService(runner, [])

  assert.deepEqual(await service.getActiveApp(), {
    bundleId: 'com.example.Writer',
    appName: 'Writer'
  })
  assert.deepEqual(calls, [
    {
      executable: 'osascript',
      args: ['-l', 'JavaScript', '-e', FRONTMOST_APPLICATION_JXA]
    }
  ])
  assert.doesNotMatch(FRONTMOST_APPLICATION_JXA, /System Events|AX[A-Z]|tell application/i)

  const malformed = new AppDetectorService({ run: async () => ({ stdout: '{}' }) }, [])
  assert.equal(await malformed.getActiveApp(), null)
})

test('installed-app discovery preserves paths with quotes, shell characters, and Unicode as argv', async () => {
  const calls: Array<{ executable: string; args: string[] }> = []
  const runner: AppDetectionCommandRunner = {
    run: async (executable, args) => {
      calls.push({ executable, args })
      if (executable === 'find') return { stdout: `${hostilePath}\n` }
      return {
        stdout:
          'kMDItemCFBundleIdentifier = "com.example.Unicode"\nkMDItemDisplayName = "O’Reilly 日本語"'
      }
    }
  }
  const service = new AppDetectorService(runner, [hostilePath])

  assert.deepEqual(await service.getAllInstalledApps(), [
    { appName: 'O’Reilly 日本語', bundleId: 'com.example.Unicode' }
  ])
  assert.deepEqual(calls[0], {
    executable: 'find',
    args: [hostilePath, '-type', 'd', '-name', '*.app', '-prune']
  })
  assert.deepEqual(calls[1], {
    executable: 'mdls',
    args: ['-name', 'kMDItemCFBundleIdentifier', '-name', 'kMDItemDisplayName', hostilePath]
  })
})

test('application discovery rejects control characters and oversized metadata and caps records', async () => {
  const paths = Array.from({ length: MAX_INSTALLED_APPLICATIONS + 3 }, (_, index) =>
    index === 0
      ? '/Applications/control.app'
      : index === 1
        ? '/Applications/oversized.app'
        : `/Applications/App-${index}.app`
  )
  const runner: AppDetectionCommandRunner = {
    run: async (executable, args) => {
      if (executable === 'find') return { stdout: `${paths.join('\n')}\n` }
      const appPath = args.at(-1) ?? ''
      if (appPath.includes('control')) {
        return {
          stdout:
            'kMDItemCFBundleIdentifier = "com.example.control"\nkMDItemDisplayName = "Bad\nName"'
        }
      }
      if (appPath.includes('oversized')) {
        return {
          stdout: `kMDItemCFBundleIdentifier = "${'x'.repeat(256)}"\nkMDItemDisplayName = "Too long"`
        }
      }
      const index = appPath.match(/App-(\d+)/)?.[1] ?? 'unknown'
      return {
        stdout: `kMDItemCFBundleIdentifier = "com.example.${index}"\nkMDItemDisplayName = "App ${index}"`
      }
    }
  }
  const service = new AppDetectorService(runner, ['/Applications'])
  const apps = await service.getAllInstalledApps()
  assert.equal(apps.length, MAX_INSTALLED_APPLICATIONS)
  assert.equal(
    apps.some((app) => app.bundleId === 'com.example.control'),
    false
  )
  assert.equal(
    apps.some((app) => app.appName === 'Bad\nName'),
    false
  )
  assert.equal(
    apps.some((app) => app.appName === 'Too long'),
    false
  )

  const hostileActive = new AppDetectorService(
    {
      run: async () => ({
        stdout: JSON.stringify({ bundleId: 'x'.repeat(256), appName: 'Bad\u0000Name' })
      })
    },
    []
  )
  assert.equal(await hostileActive.getActiveApp(), null)
})
