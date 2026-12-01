/* eslint-disable @typescript-eslint/explicit-function-return-type */

import { rmSync } from 'node:fs'
import { join } from 'node:path'

export const PACKAGED_SMOKE_READINESS_INVARIANTS = [
  'main-initialized',
  'tray-icon',
  'settings-route',
  'model-path',
  'no-runtime-compilation'
]

const invariantSet = new Set(PACKAGED_SMOKE_READINESS_INVARIANTS)

/** Returns only stable invariant IDs; evidence values and profile paths never leave the probe. */
export const readinessInvariantFailures = ({
  evidence,
  expectedModelsDirectory,
  runtimeCompilationMentioned
}) => {
  const failures = []
  if (evidence?.mainInitialized !== true) failures.push('main-initialized')
  if (evidence?.trayIconNonEmpty !== true) failures.push('tray-icon')
  if (evidence?.settingsRouteLoaded !== true) failures.push('settings-route')
  if (evidence?.modelsDirectory !== expectedModelsDirectory) failures.push('model-path')
  if (runtimeCompilationMentioned) failures.push('no-runtime-compilation')
  return failures
}

export const isReadinessInvariant = (value) => invariantSet.has(value)

/** Removes only generated smoke evidence so a restarted child must write fresh readiness. */
export const clearPackagedSmokeMarkers = (profile) => {
  for (const filename of ['packaged-smoke-readiness.json', 'packaged-smoke-lifecycle.json']) {
    rmSync(join(profile, filename), { force: true })
  }
}
