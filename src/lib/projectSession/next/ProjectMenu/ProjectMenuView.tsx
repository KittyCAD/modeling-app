import { Dialog, Popover } from '@headlessui/react'
import {
  HeaderMenuItems,
  type HeaderMenuItem,
  headerMenuPanelClassName,
} from '@src/lib/appHeader/HeaderMenu'
import {
  groupProjectMenuItems,
  type ProjectMenuGroup,
} from '@src/lib/projectSession/next/ProjectMenu/grouping'
import type { ReactNode } from 'react'

export type ProjectMenuViewItem = HeaderMenuItem & { group: ProjectMenuGroup }

/** Render the project session’s grouped actions and trigger. */
export function ProjectMenuView({
  trigger,
  items,
}: {
  trigger: ReactNode
  items: readonly ProjectMenuViewItem[]
}) {
  return (
    <Popover className="relative min-w-0 self-center [-webkit-app-region:no-drag]">
      {trigger}
      <Popover.Panel
        data-testid="project-sidebar-menu"
        className={`${headerMenuPanelClassName} left-0 max-h-[75vh] overflow-y-auto`}
      >
        {({ close }) => <ProjectActions items={items} close={close} />}
      </Popover.Panel>
    </Popover>
  )
}

function ProjectActions({
  items,
  close,
}: {
  items: readonly ProjectMenuViewItem[]
  close: () => void
}) {
  const groups = groupProjectMenuItems(items).map((group) =>
    group.map(({ group: _group, ...item }) => item)
  )
  return <HeaderMenuItems groups={groups} close={close} />
}

export function ProjectTabMenu({
  items,
  position,
  title,
  close,
}: {
  items: readonly ProjectMenuViewItem[]
  position: { left: number; top: number }
  title: string
  close: () => void
}) {
  return (
    <Dialog open onClose={close} className="relative z-50">
      <Dialog.Panel
        data-testid="project-tab-menu"
        onKeyDownCapture={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
          }
        }}
        className="workspaceDropdown fixed w-60 max-w-[95vw] overflow-y-auto rounded-lg border b-4 bg-default p-1 text-default shadow-lg [-webkit-app-region:no-drag]"
        style={{
          left: Math.max(4, Math.min(position.left, innerWidth - 244)),
          top: position.top,
          maxHeight: 'calc(100vh - ' + (position.top + 8) + 'px)',
        }}
      >
        <Dialog.Title className="truncate px-2 py-1 text-xs font-medium text-2">
          {title}
        </Dialog.Title>
        <ProjectActions items={items} close={close} />
      </Dialog.Panel>
    </Dialog>
  )
}
