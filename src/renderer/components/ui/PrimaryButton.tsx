import { ButtonHTMLAttributes, FC } from 'react'

interface PrimaryButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  className?: string
  size?: 'default' | 'small'
}

/**
 * PrimaryButton - semantic primary button for settings and general use
 */
const PrimaryButton: FC<PrimaryButtonProps> = ({
  className = '',
  children,
  size = 'default',
  ...props
}) => {
  const sizeClasses = size === 'small' ? 'h-7 px-3 text-bodyS' : 'h-8 px-4 text-bodyR'

  return (
    <button
      type="button"
      className={`${sizeClasses} font-regular rounded-md bg-primary-1 text-container-1 border border-primary-1 transition-colors
        hover:bg-primary-2 focus:outline-none focus:ring-2 focus:ring-primary-1 disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      {...props}
    >
      {children}
    </button>
  )
}

export default PrimaryButton
