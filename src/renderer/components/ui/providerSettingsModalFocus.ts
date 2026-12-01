export interface FocusTarget {
  focus: () => void
}

export interface ModalKeyEvent {
  key: string
  shiftKey: boolean
  preventDefault: () => void
}

interface ProviderSettingsModalKeyboardOptions {
  event: ModalKeyEvent
  activeElement: FocusTarget | null
  focusableElements: FocusTarget[]
  dialog: FocusTarget
  onClose: () => void
}

export const handleProviderSettingsModalKeyDown = ({
  event,
  activeElement,
  focusableElements,
  dialog,
  onClose
}: ProviderSettingsModalKeyboardOptions): void => {
  if (event.key === 'Escape') {
    event.preventDefault()
    onClose()
    return
  }

  if (event.key !== 'Tab') return
  if (focusableElements.length === 0) {
    event.preventDefault()
    dialog.focus()
    return
  }

  const first = focusableElements[0]
  const last = focusableElements[focusableElements.length - 1]
  if (event.shiftKey && activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

export const restoreProviderSettingsModalFocus = (opener: FocusTarget | null): void => {
  opener?.focus()
}
