import type { FC } from 'react'
import { Check } from 'lucide-react'

import type { ModelInstallJobSnapshot } from '@common/types/onboarding'

import {
  formatModelFailure,
  formatModelProgress,
  type MODEL_PRESENTATION
} from './onboardingWizard'

const DotMeter: FC<{ value: 1 | 2 | 3 }> = ({ value }) => (
  <span className="onboarding-dots" aria-label={`${value} of 3`}>
    {[1, 2, 3].map((dot) => (
      <i className={`onboarding-dot ${dot <= value ? 'onboarding-dot-on' : ''}`} key={dot} />
    ))}
  </span>
)

interface ModelCardProps {
  model: (typeof MODEL_PRESENTATION)[number]
  job?: ModelInstallJobSnapshot
  showInUse: boolean
  onInstall: () => void
  onCancel: () => void
}

export const OnboardingModelCard: FC<ModelCardProps> = ({
  model,
  job,
  showInUse,
  onInstall,
  onCancel
}) => {
  const active = job && ['queued', 'downloading', 'verifying', 'installing'].includes(job.phase)
  const downloading = job?.phase === 'downloading'
  const installed = job?.phase === 'installed'
  const failed = job?.phase === 'failed'
  const percentage = Math.max(0, Math.min(100, Math.round(job?.percentage ?? 0)))
  return (
    <div className="onboarding-model-card">
      <div className="onboarding-model-row">
        <div className="onboarding-model-copy">
          <div className="onboarding-model-name">
            {model.name}
            <span className="onboarding-model-size">{model.size}</span>
            {showInUse ? <span className="onboarding-in-use">In use</span> : null}
          </div>
          <div className="onboarding-model-detail">
            <span className="onboarding-meter-label">
              Speed <DotMeter value={model.speed} />
            </span>
            <span className="onboarding-meter-label">
              Accuracy <DotMeter value={model.accuracy} />
            </span>
          </div>
          {job?.phase === 'failed' ? (
            <div className="onboarding-model-detail">{formatModelFailure(job.errorCode)}</div>
          ) : null}
        </div>
        {installed ? (
          <span className="onboarding-status-line">
            <Check size={13} /> Installed
          </span>
        ) : downloading ? (
          <button className="onboarding-install" type="button" onClick={onCancel}>
            Cancel
          </button>
        ) : active ? (
          <span className="onboarding-caption">
            <span>{formatModelProgress(job)}</span>
          </span>
        ) : (
          <button className="onboarding-install" type="button" onClick={onInstall}>
            {failed ? 'Retry' : 'Install'}
          </button>
        )}
      </div>
      {active ? (
        <div className="onboarding-install-progress">
          <span
            className="onboarding-progress"
            role="progressbar"
            aria-label={`${model.name} download progress`}
            aria-valuenow={percentage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuetext={formatModelProgress(job)}
          >
            <span className="onboarding-progress-fill" style={{ width: `${percentage}%` }} />
          </span>
          <span className="onboarding-progress-label">{percentage}%</span>
        </div>
      ) : null}
    </div>
  )
}
