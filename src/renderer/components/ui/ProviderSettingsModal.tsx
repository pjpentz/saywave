import { useEffect, useRef, type FC } from 'react'
import { X } from 'lucide-react'

import Providers from '../../views/Settings/Providers'
import IconButton from './IconButton'
import {
  handleProviderSettingsModalKeyDown,
  restoreProviderSettingsModalFocus
} from './providerSettingsModalFocus'

interface ProviderSettingsModalProps {
  open: boolean
  onClose: () => void
}

/**
 * ProviderSettingsModal keeps focus in the provider editor until it is closed.
 */
const ProviderSettingsModal: FC<ProviderSettingsModalProps> = ({ open, onClose }) => {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open) return

    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent): void => {
      const dialog = dialogRef.current
      if (!dialog) return
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
      handleProviderSettingsModalKeyDown({
        event,
        activeElement:
          document.activeElement instanceof HTMLElement ? document.activeElement : null,
        focusableElements: focusable,
        dialog,
        onClose: onCloseRef.current
      })
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      restoreProviderSettingsModalFocus(openerRef.current)
    }
  }, [open])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <button
        type="button"
        aria-label="Close provider settings"
        tabIndex={-1}
        className="absolute inset-0 bg-overlay-scrim/40 transition-opacity"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="provider-settings-title"
        tabIndex={-1}
        className="relative z-10 mx-4 w-full max-w-xl rounded-lg border border-border-2 bg-container-1 p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4 mb-6">
          <div className="flex-1">
            <h2 id="provider-settings-title" className="mb-1 text-h1 font-medium text-text-icon-4">
              Add your OpenAI API key
            </h2>
            <p className="text-bodyS text-text-icon-3">
              Saved to your keychain, sent only to OpenAI
            </p>
          </div>
          <IconButton
            ref={closeButtonRef}
            onClick={onClose}
            aria-label="Close provider settings"
            tooltip="Close"
            tooltipPosition="left"
          >
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
        <Providers />
      </div>
    </div>
  )
}

export default ProviderSettingsModal
