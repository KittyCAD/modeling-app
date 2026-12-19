import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import { Manufacturing as JobsList } from '@src/lib/manufacturing/JobsList'
import { destinationFor } from '@src/lib/home/openWorkspace'
import { useInterfaceShortcuts } from '@src/lib/home/interfaceShortcuts'
import {
  factoryJobsFacet,
  factoryJobsNoticeFacet,
} from '@src/lib/home/registry/contract'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import styles from './DesignAreas.module.css'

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

export function Manufacturing() {
  useSignals()
  const { registry } = useApp()
  const available = destinationFor(
    'Manufacture',
    registry.observe(workspaceDefinitionsFacet).value
  )
  const notice = registry.observe(factoryJobsNoticeFacet).value
  const jobs = registry.observe(factoryJobsFacet).value
  return <JobsList available={!!available} notice={notice} history={{ jobs }} />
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
