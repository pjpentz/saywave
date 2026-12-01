import { FC, ReactNode } from 'react'

interface BadgeProps {
  size?: 'regular' | 'small'
  className?: string
  children: ReactNode
}

/**
 * Badge - semantic badge for hotkeys and overlays
 */
const Badge: FC<BadgeProps> = ({ size = 'regular', className = '', children }) => {
  const regular =
    'inline-flex h-6 items-center rounded-md border-[1.5px] border-border-3 bg-container-1 px-2 text-bodyS font-medium text-text-icon-4'
  const small =
    'inline-flex h-[18px] items-center rounded bg-secondary-1 px-1.5 pb-1 pt-0.5 text-[11px] font-regular leading-3 text-text-icon-3'
  return (
    <span className={[size === 'small' ? small : regular, className].join(' ')}>{children}</span>
  )
}

export default Badge
