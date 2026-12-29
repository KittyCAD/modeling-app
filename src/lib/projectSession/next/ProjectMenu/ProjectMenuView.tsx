import { Popover } from '@headlessui/react'
import {
  HeaderMenuItems,
  headerMenuItemClassName,
  headerMenuPanelClassName,
  type HeaderMenuItem,
} from '@src/lib/appHeader/HeaderMenu'
import {
  groupProjectMenuItems,
  type ProjectMenuGroup,
} from '@src/lib/projectSession/next/ProjectMenu/grouping'
import type { ReactNode } from 'react'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectMenuItem } from '@src/lib/projectSession/next/projectMenu'

export type ProjectMenuViewItem = HeaderMenuItem & { group: ProjectMenuGroup }

export function projectMenuItems(
  items: readonly ProjectMenuItem[],
  session: OpenProjectSession
): ProjectMenuViewItem[] {
  return items
    .filter((item) => !item.isVisible || item.isVisible(session))
    .map(({ id, group, Component }) => ({
      id,
      group,
      kind: 'custom',
      render: (close) => (
        <Component
          session={session}
          className={headerMenuItemClassName}
          close={close}
        />
      ),
    }))
}

export function projectActionGroups(items: readonly ProjectMenuViewItem[]) {
  return groupProjectMenuItems(items).map((group) =>
    group.map(({ group: _group, ...item }) => item)
  )
}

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
        {({ close }) => (
          <HeaderMenuItems groups={projectActionGroups(items)} close={close} />
        )}
      </Popover.Panel>
    </Popover>
  )
}
