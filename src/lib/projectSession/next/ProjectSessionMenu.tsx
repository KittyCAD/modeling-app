import { ProjectMenuView } from '@src/lib/projectSession/next/ProjectMenu/ProjectMenuView'
import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  headerMenuItemClassName,
  projectMenuCaretClassName,
  projectMenuTriggerClassName,
} from '@src/lib/appHeader/HeaderMenu'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectMenuItem } from '@src/lib/projectSession/next/projectMenu'

/** Project actions stay bound to the captured project session, independent of legacy modeling. */
export function ProjectSessionMenu({
  items,
  session,
}: {
  items: readonly ProjectMenuItem[]
  session: OpenProjectSession
}) {
  useSignals()
  const visible = items.filter(
    (item) => !item.isVisible || item.isVisible(session)
  )
  const project = session.project.value
  return (
    <div className="flex min-w-0 max-w-[22vw] items-center">
      <ProjectMenuView
        items={visible.map(({ id, group, Component }) => ({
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
        }))}
        trigger={
          <h1 className="m-0 min-w-0 text-sm font-normal text-default">
            <Popover.Button
              data-testid="project-sidebar-toggle"
              className={projectMenuTriggerClassName}
              title={project.contents.path}
            >
              <CustomIcon
                name="folder"
                aria-hidden
                className="h-4 w-4 shrink-0 text-2"
              />
              <span
                data-testid="app-header-project-name"
                className="min-w-0 truncate text-sm text-default"
              >
                {project.metadata.title}
              </span>
              <CustomIcon
                name="caretDown"
                aria-hidden
                className={projectMenuCaretClassName}
              />
            </Popover.Button>
          </h1>
        }
      />
    </div>
  )
}
