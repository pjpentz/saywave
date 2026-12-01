import { useEffect, useState, type FC } from 'react'

import { SettingsKeys } from '@common/ipcEvents'
import Dropdown from '@renderer/components/ui/Dropdown'
import { useTheme, type ThemeMode } from '@renderer/hooks/useTheme'
import { unwrapSettingValue } from '@renderer/hooks/settingValue'

const General: FC = () => {
  const [theme, setTheme] = useTheme()
  // Cues default on; the row reflects the stored value once main answers.
  const [playSounds, setPlaySounds] = useState(true)

  useEffect(() => {
    let disposed = false
    void window.api
      .getSetting(SettingsKeys.PLAY_SOUNDS)
      .then((result) => {
        if (!disposed && unwrapSettingValue(result) === false) setPlaySounds(false)
      })
      .catch(() => console.error('[Settings] Failed to load the sound preference'))
    return () => {
      disposed = true
    }
  }, [])

  const togglePlaySounds = (): void => {
    const next = !playSounds
    setPlaySounds(next)
    void window.api
      .setSetting(SettingsKeys.PLAY_SOUNDS, next)
      .then((response) => {
        if (response.status !== 'success') setPlaySounds(!next)
      })
      .catch(() => setPlaySounds(!next))
  }

  return (
    <div className="overflow-hidden rounded-[10px] border border-border-1 bg-container-1">
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0">
          <div className="text-bodyR text-text-icon-5">Theme</div>
          <div className="text-bodyS text-text-icon-3">Light, dark, or system</div>
        </div>
        <div className="w-[106px] shrink-0">
          <Dropdown
            value={theme}
            onChange={(value) => setTheme(value as ThemeMode)}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' }
            ]}
          />
        </div>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-border-1 px-4 py-3">
        <div className="min-w-0">
          <div className="text-bodyR text-text-icon-5">Play sounds</div>
          <div className="text-bodyS text-text-icon-3">
            Quiet cues when a recording starts, stops, or is cancelled
          </div>
        </div>
        {/* Design "Switch": 32×20 pill, 2px padding, 16px knob in the container color. */}
        <button
          type="button"
          role="switch"
          aria-checked={playSounds}
          aria-label="Play sounds"
          onClick={togglePlaySounds}
          className={`flex h-5 w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
            playSounds
              ? 'justify-end bg-primary-1 hover:bg-primary-4'
              : 'justify-start bg-secondary-3 hover:bg-secondary-4'
          }`}
        >
          <span aria-hidden="true" className="h-4 w-4 rounded-full bg-container-1" />
        </button>
      </div>
    </div>
  )
}

export default General
