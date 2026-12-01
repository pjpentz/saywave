import { ButtonHTMLAttributes, forwardRef } from 'react'

interface SecondaryButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  className?: string
  size?: 'default' | 'small'
}

/**
 * SecondaryButton - semantic secondary button for settings and general use
 */
const SecondaryButton = forwardRef<HTMLButtonElement, SecondaryButtonProps>(
  ({ className = '', children, size = 'default', ...props }, ref) => {
    const sizeClasses = size === 'small' ? 'h-7 px-2.5 text-bodyS' : 'h-8 px-3 text-bodyR'

    return (
      <button
        type="button"
        className={`${sizeClasses} font-medium rounded-md bg-secondary-2 text-text-icon-4 transition-colors
          hover:bg-secondary-3 focus:outline-none focus:ring-2 focus:ring-secondary-3 disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
        ref={ref}
        {...props}
      >
        {children}
      </button>
    )
  }
)

SecondaryButton.displayName = 'SecondaryButton'

export default SecondaryButton
