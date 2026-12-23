import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { Menu } from '@headlessui/react'
import { useContext } from 'react'
import { HeaderMenu } from '@src/components/layout/Panel/HeaderMenu'
import styles from './HomeModelingShortcuts.module.css'
import { AreaChoices, AreaMenu } from '@src/lib/workspaces/AreaMenu'

const shortcuts = [
  { id: 'kcl.feature-tree', name: 'Feature Tree', icon: 'model' },
  { id: 'files', name: 'Project Files', icon: 'folder' },
  { id: 'editors.code', name: 'KCL', icon: 'code' },
] as const

export function HomeToolbarButton({
  show,
  disabledReason,
}: {
  show?: () => void
  disabledReason?: string
}) {
  return (
    <AreaMenu>
      <ActionButton
        Element="button"
        type="button"
        variant="ghost"
        size="sm"
        iconOnly
        className="order-first"
        aria-label="Show toolbar"
        disabled={!show || !!disabledReason}
        onClick={show}
      >
        <CustomIcon name="sketch" aria-hidden />
        <Tooltip position="bottom" keepInViewport>
          {disabledReason ?? 'Show toolbar'}
        </Tooltip>
      </ActionButton>
    </AreaMenu>
  )
}

export function HomeModelingShortcuts({
  openArea,
}: {
  openArea: (id: string) => void
}) {
  const choices = useContext(AreaChoices)
  const available = shortcuts.filter(({ id }) =>
    choices.some((area) => area.id === id)
  )
  if (!available.length) return null
  return (
    <AreaMenu persistent>
      <div className={styles.compact}>
        <HeaderMenu buttonLabel="Modeling shortcuts">
          {available.map(({ id, name }) => (
            <Menu.Item key={id}>
              <button
                type="button"
                className="menuButton"
                onClick={() => openArea(id)}
              >
                {name}
              </button>
            </Menu.Item>
          ))}
        </HeaderMenu>
      </div>
      <div role="group" aria-label="Modeling shortcuts" className={styles.row}>
        {available.map(({ id, name, icon }) => (
          <ActionButton
            key={id}
            Element="button"
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            aria-label={name}
            onClick={() => openArea(id)}
          >
            <CustomIcon name={icon} aria-hidden />
            <Tooltip position="bottom" keepInViewport>
              Open {name === 'KCL' ? 'KCL in Code' : name}
            </Tooltip>
          </ActionButton>
        ))}
      </div>
    </AreaMenu>
  )
}
