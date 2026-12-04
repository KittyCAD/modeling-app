import type { Editor } from '@src/lib/editors/registry/contract'
import { ProjectMenuView } from '@src/components/ProjectMenu/ProjectMenuView'
import { Popover } from '@headlessui/react'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  headerMenuItemClassName,
  projectMenuCaretClassName,
  projectMenuLabelClassName,
  projectMenuTriggerClassName,
} from '@src/components/HeaderMenu'
import type { App } from '@src/lib/app'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  projectBreadcrumbItemsFacet,
  projectMenuItemsFacet,
} from '@src/lib/projectSession/next/projectMenu'

/** Project actions stay bound to the captured project session, independent of legacy modeling. */
export function ProjectSessionMenu({
  app,
  session,
  activeEditor,
}: {
  app: App
  session: OpenProjectSession
  activeEditor?: Editor
}) {
  useSignals()
  const items = app.registry
    .observe(projectMenuItemsFacet)
    .value.filter((item) => !item.isVisible || item.isVisible(session))
  const breadcrumbs = app.registry.observe(projectBreadcrumbItemsFacet).value
  const project = session.project.value
  return (
    <div className="flex min-w-0 items-stretch gap-2">
      <ProjectMenuView
        items={items.map(({ id, group, Component }) => ({
          id,
          group,
          kind: 'custom',
          render: (close) => (
            <Component
              app={app}
              session={session}
              className={headerMenuItemClassName}
              close={close}
            />
          ),
        }))}
        trigger={
          <h1 className="min-w-0 text-sm font-normal text-default">
            <Popover.Button
              data-testid="project-sidebar-toggle"
              className={projectMenuTriggerClassName}
              title={project.contents.path}
            >
              <div className={projectMenuLabelClassName}>
                <span
                  data-testid="app-header-project-name"
                  className="min-w-0 truncate text-default whitespace-nowrap"
                >
                  {project.metadata.title}
                </span>
                {breadcrumbs.map(({ id, Component }) => (
                  <Component
                    key={id}
                    session={session}
                    activeEditor={activeEditor}
                  />
                ))}
              </div>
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
