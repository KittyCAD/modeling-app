import { useApp } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { isHomePreview } from '@src/lib/workspaces/tabs'
import type { Editor } from '@src/lib/editors/registry/contract'
import { ActiveFileBreadcrumb } from '@src/lib/projectSession/next/ActiveFileBreadcrumb'
import {
  ProjectMenuView,
  ProjectTabMenu,
  type ProjectMenuViewItem,
} from '@src/lib/projectSession/next/ProjectMenu/ProjectMenuView'
import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  headerMenuItemClassName,
  projectMenuCaretClassName,
  projectMenuLabelClassName,
  projectMenuTriggerClassName,
} from '@src/lib/appHeader/HeaderMenu'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ProjectMenuItem } from '@src/lib/projectSession/next/projectMenu'

/** Project actions stay bound to the captured project session, independent of legacy modeling. */
export function ProjectSessionMenu({
  items,
  activeEditor,
  session,
}: {
  activeEditor?: Editor
  items: readonly ProjectMenuItem[]
  session: OpenProjectSession
}) {
  useSignals()
  const store = useApp().registry.optional(workspaceTabsService)
  const active = store?.items.value.find(
    (tab) =>
      tab.id === store.activeId.value &&
      tab.scope !== 'global' &&
      tab.opening === session &&
      !isHomePreview(tab)
  )
  const visible = items.filter(
    (item) => !item.isVisible || item.isVisible(session)
  )
  const request = store?.projectMenu.value
  const actions: ProjectMenuViewItem[] = visible.map(
    ({ id, group, Component }) => ({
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
    })
  )
  const project = session.project.value
  return (
    <div className="flex min-w-0 items-stretch gap-2">
      {store && request && active?.id === request.tabId && (
        <ProjectTabMenu
          items={actions}
          title={project.metadata.title}
          position={request}
          close={() => {
            store.setProjectMenu()
          }}
        />
      )}
      <h1
        data-testid="project-sidebar-toggle"
        aria-label={active ? project.metadata.title : undefined}
        title={project.contents.path}
        className={
          active
            ? 'sr-only'
            : 'flex min-w-0 items-center gap-1 self-center px-2 text-sm font-normal text-default [-webkit-app-region:no-drag]'
        }
      >
        {!active && (
          <div className={projectMenuLabelClassName}>
            <ProjectMenuView
              items={actions}
              trigger={
                <Popover.Button className={projectMenuTriggerClassName}>
                  <span
                    data-testid="app-header-project-name"
                    className="min-w-0 truncate text-default whitespace-nowrap"
                  >
                    {project.metadata.title}
                  </span>
                  <CustomIcon
                    name="caretDown"
                    aria-hidden
                    className={projectMenuCaretClassName}
                  />
                </Popover.Button>
              }
            />
            <ActiveFileBreadcrumb
              session={session}
              activeEditor={activeEditor}
            />
          </div>
        )}
      </h1>
    </div>
  )
}
