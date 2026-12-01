import { FC } from 'react'

import General from './General'
import SpeechToText from './SpeechToText'
import OfflineModels from './OfflineModels'
import Providers from './Providers'
import Hotkeys from './Hotkeys'
import Permissions from './Permissions'

/**
 * Main Settings page component (consolidated layout)
 * Renders all settings sections in a single scrollable view with Apple-style card layout
 */
const SettingsPage: FC = () => {
  return (
    <div className="flex justify-center items-start w-full h-full">
      <div className="bg-container-2 rounded-lg border border-border-2 w-full max-w-[calc(100vw-16px)] h-[calc(100vh-16px)] mt-2 mr-2 mb-2 ml-0 flex flex-col">
        {/* Content Header */}
        <div className="relative h-10 flex items-center border-b border-border-2 draggable px-8 sticky top-0 z-10 rounded-t-lg">
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-h1 font-medium text-text-icon-3 whitespace-nowrap pointer-events-none">
            Settings
          </span>
        </div>

        {/* Scrollable content */}
        <div className="flex flex-1 flex-col items-center space-y-8 overflow-y-auto p-6">
          <section className="w-full max-w-[600px]">
            <h2 className="mb-2 text-h2 font-medium text-text-icon-3">Appearance and sound</h2>
            <General />
          </section>
          <section className="w-full max-w-[600px]">
            <h2 className="mb-2 text-h2 font-medium text-text-icon-3">Keyboard shortcuts</h2>
            <Hotkeys />
          </section>

          {/* Speech-to-text section */}
          <section className="w-full max-w-[600px]">
            <h2 className="mb-2 text-h2 font-medium text-text-icon-3">Speech-to-text</h2>
            <SpeechToText />
          </section>
          <section className="w-full max-w-[600px]">
            <h2 className="mb-2 text-h2 font-medium text-text-icon-3">OpenAI API key</h2>
            <Providers />
          </section>
          {/* Offline models section */}
          <section className="w-full max-w-[600px]">
            <h2 className="mb-2 text-h2 font-medium text-text-icon-3">OpenAI Whisper models</h2>
            <OfflineModels />
          </section>
          <section className="w-full max-w-[600px]">
            <h2 className="mb-2 text-h2 font-medium text-text-icon-3">Permissions</h2>
            <Permissions />
          </section>
        </div>
      </div>
    </div>
  )
}

export default SettingsPage
