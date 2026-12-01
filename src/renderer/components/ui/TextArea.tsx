import { forwardRef, TextareaHTMLAttributes } from 'react'

/**
 * TextArea
 * - Shared textarea field styling
 */
const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className = '', ...props }, ref) => (
    <textarea
      ref={ref}
      className={`px-3 py-2 w-full rounded-lg bg-container-1 border-[1.5px] border-border-3 text-bodyR font-regular text-text-icon-5 placeholder:text-text-icon-3 placeholder:font-regular placeholder:text-bodyR transition-colors
        hover:border-border-4 focus:border-border-5 focus:outline-none
        ${className}`}
      {...props}
    />
  )
)

TextArea.displayName = 'TextArea'

export default TextArea
