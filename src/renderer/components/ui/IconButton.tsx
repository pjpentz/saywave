import { ButtonHTMLAttributes, forwardRef, ReactNode } from 'react'

import Tooltip from './Tooltip'

/**
 * IconButton is a small, square, icon-only button for toolbar/actions.
 * @param aria-label - Accessible label for the button (required).
 * @param children - The icon to render.
 * @param className - Optional additional class names.
 * @param rest - Other button props (onClick, disabled, etc.).
 * @param tooltip - Optional tooltip text to display on hover.
 * @param tooltipPosition - Optional tooltip position ('top' | 'bottom' | 'left' | 'right', default 'top').
 */
interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode
  'aria-label': string
  className?: string
  tooltip?: string
  tooltipPosition?: 'top' | 'bottom' | 'left' | 'right'
}

/**
 * IconButton
 * - Default: text-text-icon-3
 * - Hovered: text-text-icon-3 bg-secondary-1
 * - Pressed: text-text-icon-3 bg-secondary-2
 * - Tooltip position: top (default), bottom, left, right
 */
const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { children, className = '', tooltip, tooltipPosition = 'top', ...props },
  ref
) {
  const button = (
    <button
      ref={ref}
      type="button"
      className={`w-7 h-7 rounded-lg text-text-icon-3 transition-colors flex items-center justify-center
        hover:bg-secondary-1 active:bg-secondary-2
        ${className}`}
      {...props}
    >
      {children}
    </button>
  )

  return tooltip ? (
    <Tooltip label={tooltip} side={tooltipPosition}>
      {button}
    </Tooltip>
  ) : (
    button
  )
})

export default IconButton
