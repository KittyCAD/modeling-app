import styles from './SettingsHeader.module.css'
import type { CustomIconName } from '@src/components/CustomIcon'
import { CustomIcon } from '@src/components/CustomIcon'

interface SettingsTabButtonProps {
  checked: boolean
  icon: CustomIconName
  text: string
}

export function SettingsTabButton(props: SettingsTabButtonProps) {
  const { checked, icon, text } = props
  return (
    <div title={text} className={styles.tab}>
      <CustomIcon
        name={icon}
        aria-hidden="true"
        className={`h-5 w-5 ${checked ? 'text-primary' : ''}`}
      />
      <span>{text}</span>
    </div>
  )
}
