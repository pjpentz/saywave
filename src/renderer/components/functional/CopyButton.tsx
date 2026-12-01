import { FC, useEffect, useState } from 'react'
import { Copy, Check } from 'lucide-react'
import IconButton from '@renderer/components/ui/IconButton'

interface CopyButtonProps {
  /** Function to call when copy button is clicked */
  onCopy: () => Promise<void>
  /** Whether the copy operation is in progress */
  isCopying: boolean
  /** Whether the copy operation was successful */
  copySuccess: boolean
  /** Optional class name for additional styling */
  className?: string
}

/**
 * CopyButton using IconButton
 * Shows a tooltip 'Copy text' on hover. Shows a checkmark when copySuccess is true.
 */
export const CopyButton: FC<CopyButtonProps> = ({
  onCopy,
  isCopying,
  copySuccess,
  className = ''
}) => {
  const [showCheck, setShowCheck] = useState(false)

  useEffect(() => {
    if (copySuccess) {
      setShowCheck(true)
      const timeout = setTimeout(() => setShowCheck(false), 1200)
      return () => clearTimeout(timeout)
    }
    return undefined
  }, [copySuccess])

  return (
    <IconButton
      aria-label="Copy text"
      tooltip="Copy text"
      onClick={onCopy}
      disabled={isCopying}
      className={className}
      tooltipPosition="left"
    >
      {showCheck ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
    </IconButton>
  )
}
