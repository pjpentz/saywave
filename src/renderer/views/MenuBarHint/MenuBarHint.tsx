import type { FC } from 'react'

const MenuBarHint: FC = () => {
  const message = new URLSearchParams(window.location.search).get('message') ?? '⌥ Space anywhere'
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-1">
      <div
        role="status"
        aria-live="polite"
        className="flex h-full w-full items-center justify-center rounded-xl border border-border-1 bg-container-1 px-4 text-center text-bodyR font-medium text-text-icon-5 shadow-lg"
      >
        {message}
      </div>
    </div>
  )
}

export default MenuBarHint
