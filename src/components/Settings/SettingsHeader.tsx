import { CustomIcon } from '@src/components/CustomIcon'
import { SettingsSearchBar } from '@src/components/Settings/SettingsSearchBar'
import { SettingsTabs } from '@src/components/Settings/SettingsTabs'
import headerStyles from './SettingsHeader.module.css'

interface SettingsHeaderProps {
  close: () => void
  hasOpenProject: boolean
  value: string
  onChange: (tab: string) => void
  keybinding?: string
}

export function SettingsHeader({
  close,
  hasOpenProject,
  value,
  onChange,
  keybinding,
}: SettingsHeaderProps) {
  return (
    <div className={headerStyles.header} data-tab={value}>
      <h1 className={headerStyles.title}>Settings</h1>
      <SettingsTabs
        value={value}
        onChange={onChange}
        showProjectTab={hasOpenProject}
      />
      <div className={headerStyles.search}>
        <SettingsSearchBar
          keybinding={keybinding}
          hasOpenProject={hasOpenProject}
        />
      </div>
      <button
        type="button"
        onClick={close}
        aria-label="Close settings"
        className="m-0 flex h-7 w-7 shrink-0 items-center justify-center border-none p-0 text-2 hover:bg-2 hover:text-default focus-visible:ring-2 focus-visible:ring-primary"
        data-testid="settings-close-button"
      >
        <CustomIcon name="close" aria-hidden="true" className="w-5 h-5" />
      </button>
    </div>
  )
}
