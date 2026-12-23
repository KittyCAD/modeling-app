import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import { AreaMenu } from '@src/lib/workspaces/AreaMenu'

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
  return (
    <AreaMenu>
      <div
        role="group"
        aria-label="Modeling shortcuts"
        data-home-modeling-shortcuts=""
        className="flex items-center"
      >
        {shortcuts.map(({ id, name, icon }) => (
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
