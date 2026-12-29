import type { SettingsPage } from '@src/registry/contracts/settingsPages'
import type { SettingsTab } from '@src/lib/settings/navigation'
import { ActionButton } from '@src/components/ActionButton'
import { SettingsSearchBar } from '@src/lib/settings/components/SettingsSearchBar'
import { SettingsTabs } from '@src/lib/settings/components/SettingsTabs'
import headerStyles from './SettingsHeader.module.css'

interface SettingsHeaderProps {
  close: () => void
  hasOpenProject: boolean
  value: SettingsTab
  onChange: (tab: SettingsTab) => void
  pluginPages?: readonly SettingsPage[]
  keybinding?: string
}

export function SettingsHeader({
  close,
  hasOpenProject,
  value,
  onChange,
  pluginPages,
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
          pluginPages={pluginPages}
          keybinding={keybinding}
          hasOpenProject={hasOpenProject}
        />
      </div>
      <ActionButton
        Element="button"
        size="sm"
        variant="secondary"
        iconOnly
        iconStart={{ icon: 'close' }}
        type="button"
        onClick={close}
        aria-label="Close settings"
        data-testid="settings-close-button"
      />
    </div>
  )
}
