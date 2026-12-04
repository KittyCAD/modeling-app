import { Popover } from '@headlessui/react'
import {
  HeaderMenuItems,
  type HeaderMenuItem,
  headerMenuPanelClassName,
} from '@src/components/HeaderMenu'
import {
  groupProjectMenuItems,
  type ProjectMenuGroup,
} from '@src/components/ProjectMenu/grouping'
import type { ReactNode } from 'react'

export type ProjectMenuViewItem = HeaderMenuItem & { group: ProjectMenuGroup }

/** Both project shells supply their own trigger and actions to the same menu presentation. */
export function ProjectMenuView({
  trigger,
  items,
}: {
  trigger: ReactNode
  items: readonly ProjectMenuViewItem[]
}) {
  const groups = groupProjectMenuItems(items).map((group) =>
    group.map(({ group: _group, ...item }) => item)
  )
  return (
    <Popover className="relative min-w-0 self-center [-webkit-app-region:no-drag]">
      {trigger}
      <Popover.Panel
        data-testid="project-sidebar-menu"
        className={`${headerMenuPanelClassName} left-0`}
      >
        {({ close }) => <HeaderMenuItems groups={groups} close={close} />}
      </Popover.Panel>
    </Popover>
  )
}
