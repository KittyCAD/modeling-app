import type { SettingsTab } from '@src/lib/settings/navigation'
import styles from './SettingsHeader.module.css'
import { RadioGroup } from '@headlessui/react'

import { SettingsTabButton } from '@src/lib/settings/components/SettingsTabButton'

interface SettingsTabButtonProps {
  value: SettingsTab
  onChange: (value: SettingsTab) => void
  showProjectTab: boolean
}

export function SettingsTabs({
  value,
  onChange,
  showProjectTab,
}: SettingsTabButtonProps) {
  return (
    <RadioGroup
      value={value}
      onChange={onChange}
      aria-label="Settings tabs"
      className={styles.tabs}
    >
      <RadioGroup.Option value="user">
        {({ checked }) => (
          <SettingsTabButton checked={checked} icon="person" text="User" />
        )}
      </RadioGroup.Option>
      {showProjectTab && (
        <RadioGroup.Option value="project">
          {({ checked }) => (
            <SettingsTabButton
              checked={checked}
              icon="folder"
              text="This project"
            />
          )}
        </RadioGroup.Option>
      )}
      <RadioGroup.Option value="keybindings">
        {({ checked }) => (
          <SettingsTabButton
            checked={checked}
            icon="keyboard"
            text="Keybindings"
          />
        )}
      </RadioGroup.Option>
      <RadioGroup.Option value="plugins">
        {({ checked }) => (
          <SettingsTabButton checked={checked} icon="function" text="Plugins" />
        )}
      </RadioGroup.Option>
    </RadioGroup>
  )
}
