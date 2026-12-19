import { useInterfaceShortcuts } from '@src/lib/home/interfaceShortcuts'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { listStyles as styles } from '@src/lib/homeProjects/listStyles'

function DashboardButton({
  onClick,
  label,
  icon,
  primary = false,
  size = 'md',
}: {
  onClick?: () => void
  label: string
  primary?: boolean
  size?: 'sm' | 'md' | 'lg'
  icon?: CustomIconName
}) {
  return (
    <ActionButton
      Element="button"
      type="button"
      aria-disabled={onClick ? undefined : true}
      onClick={onClick}
      title={label}
      aria-label={label}
      variant={primary ? 'primary' : 'secondary'}
      size={size}
    >
      {icon && <CustomIcon name={icon} aria-hidden="true" />}
      <span>{label}</span>
    </ActionButton>
  )
}

export function Interface() {
  const shortcuts = useInterfaceShortcuts()
  return (
    <section
      aria-label="Interface"
      className={`${styles.body} bg-default text-default`}
    >
      <div className={styles.shortcutScroll}>
        <div className={`${styles.content} ${styles.shortcuts}`}>
          {shortcuts.map(({ label, icon, onClick }) => (
            <DashboardButton
              size="lg"
              key={label}
              label={label}
              icon={icon}
              onClick={onClick}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
