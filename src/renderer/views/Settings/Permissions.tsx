import { useCallback, useEffect, useState, type FC } from 'react'
import type {
  AccessibilityPermissionState,
  MicrophonePermissionState,
  OnboardingPermissionKind,
  OnboardingPermissionProbe
} from '@common/types/onboarding'
import PrimaryButton from '@renderer/components/ui/PrimaryButton'
import SecondaryButton from '@renderer/components/ui/SecondaryButton'

const microphoneLabel: Record<MicrophonePermissionState, string> = {
  'not-determined': 'Not requested',
  granted: 'Enabled for dictation',
  denied: 'Denied',
  restricted: 'Restricted',
  unknown: 'Unknown'
}

const accessibilityLabel: Record<AccessibilityPermissionState, string> = {
  'not-granted': 'Not enabled',
  'relaunch-required': 'Relaunch required',
  ready: 'Enabled for text insertion',
  unknown: 'Unknown'
}

const Permissions: FC = () => {
  const [probe, setProbe] = useState<OnboardingPermissionProbe>({
    microphone: 'unknown',
    accessibility: 'unknown'
  })
  const [microphoneName, setMicrophoneName] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    const [snapshotResult, microphoneResult] = await Promise.allSettled([
      window.api.getOnboardingSnapshot(),
      window.api.getDefaultMicrophoneName()
    ])
    setProbe(
      snapshotResult.status === 'fulfilled'
        ? snapshotResult.value.permissions
        : { microphone: 'unknown', accessibility: 'unknown' }
    )
    setMicrophoneName(
      microphoneResult.status === 'fulfilled' && microphoneResult.value.status === 'success'
        ? microphoneResult.value.name
        : null
    )
  }, [])

  useEffect(() => {
    void refresh()
    const unsubscribe = window.api.onOnboardingSnapshotChanged((snapshot) =>
      setProbe(snapshot.permissions)
    )
    window.addEventListener('focus', refresh)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  const open = (kind: OnboardingPermissionKind): void => {
    void window.api.openPermissionRecoverySettings(kind)
  }

  return (
    <div className="divide-y divide-border-1 overflow-hidden rounded-[10px] border border-border-1 bg-container-1">
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-bodyR text-text-icon-5">Microphone</div>
          {microphoneName ? (
            <div className="truncate text-bodyS text-text-icon-3" title={microphoneName}>
              {microphoneName}
            </div>
          ) : null}
          <div className="text-bodyS text-text-icon-3">{microphoneLabel[probe.microphone]}</div>
        </div>
        <SecondaryButton onClick={() => open('microphone')}>Open settings</SecondaryButton>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="text-bodyR text-text-icon-5">Accessibility</div>
          <div className="text-bodyS text-text-icon-3">
            {accessibilityLabel[probe.accessibility]}
          </div>
        </div>
        {probe.accessibility === 'relaunch-required' ? (
          <PrimaryButton onClick={() => void window.api.relaunchSettingsForAccessibility()}>
            Relaunch
          </PrimaryButton>
        ) : (
          <SecondaryButton onClick={() => open('accessibility')}>Open settings</SecondaryButton>
        )}
      </div>
    </div>
  )
}

export default Permissions
