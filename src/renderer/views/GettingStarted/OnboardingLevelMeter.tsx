import type { FC } from 'react'

const METER_BARS = 38
const METER_MIN_BAR_PX = 3
const METER_MAX_BAR_PX = 22

/**
 * Fixed shape of the meter: tallest at the centre and tapering to the edges,
 * with a slight texture so a rising level reads as a voice rather than a solid
 * block. It scales the live level rather than being added to it, so silence is
 * flat and every bar's movement comes from real input.
 */
const METER_PROFILE = Array.from({ length: METER_BARS }, (_, index) => {
  const halfSpan = (METER_BARS - 1) / 2
  const distanceFromCentre = Math.abs(index - halfSpan) / halfSpan
  const arch = Math.cos(distanceFromCentre * (Math.PI / 2))
  return (0.35 + 0.65 * arch) * (0.82 + 0.18 * Math.sin(index * 1.9))
})

/**
 * A pure function of the current level: the meter responds in place around its
 * centre and keeps no history, so nothing about what is displayed depends on
 * React's render scheduling. Smoothing belongs to the sampling loop that owns
 * the microphone, not to this component.
 */
export const OnboardingLevelMeter: FC<{ level: number }> = ({ level }) => (
  <div className="onboarding-level" role="img" aria-label="Live microphone level">
    {METER_PROFILE.map((weight, index) => (
      <span
        key={index}
        className="onboarding-level-bar"
        style={{
          height: METER_MIN_BAR_PX + level * weight * (METER_MAX_BAR_PX - METER_MIN_BAR_PX)
        }}
      />
    ))}
  </div>
)
