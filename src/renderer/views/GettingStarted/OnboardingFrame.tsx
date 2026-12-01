import type { FC } from 'react'

export const OnboardingHeader: FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
  <header className="onboarding-header">
    <h1 className="onboarding-title">{title}</h1>
    {subtitle ? <p className="onboarding-subtitle">{subtitle}</p> : null}
  </header>
)

interface FooterProps {
  onBack?: () => void
  onPrimary: () => void
  primaryLabel: string
  primaryDisabled?: boolean
  primaryRef: React.RefObject<HTMLButtonElement>
}

export const OnboardingFooter: FC<FooterProps> = ({
  onBack,
  onPrimary,
  primaryLabel,
  primaryDisabled,
  primaryRef
}) => (
  <footer className="onboarding-footer">
    {onBack ? (
      // Back uses the ghost treatment: plain text one shade lighter than
      // the default, no underline, border, or accent.
      <button type="button" className="onboarding-ghost" onClick={onBack}>
        Back
      </button>
    ) : (
      <span />
    )}
    <div className="onboarding-footer-actions">
      <button
        ref={primaryRef}
        type="button"
        className="onboarding-primary"
        disabled={primaryDisabled}
        onClick={onPrimary}
      >
        {primaryLabel}
      </button>
    </div>
  </footer>
)

interface ScreenFrameProps {
  title: string
  subtitle?: string
  error?: string | null
  children: React.ReactNode
  onBack: () => void
  onPrimary: () => void
  primaryDisabled?: boolean
  primaryRef: React.RefObject<HTMLButtonElement>
}

export const OnboardingFrame: FC<ScreenFrameProps> = ({
  title,
  subtitle,
  error,
  children,
  onBack,
  onPrimary,
  primaryDisabled,
  primaryRef
}) => (
  <section className="onboarding-screen" key={title}>
    <div className="onboarding-content">
      <OnboardingHeader title={title} subtitle={subtitle} />
      {error ? (
        <p className="onboarding-error" role="alert">
          {error}
        </p>
      ) : null}
      {children}
    </div>
    <OnboardingFooter
      onBack={onBack}
      onPrimary={onPrimary}
      primaryLabel="Continue"
      primaryDisabled={primaryDisabled}
      primaryRef={primaryRef}
    />
  </section>
)
