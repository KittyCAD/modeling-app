import { ArrangeBarProvider } from '@src/lib/workspaces/ArrangeBarTarget'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import type { createHomeWorkspace } from '@src/lib/home/workspace'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, type ReactNode } from 'react'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { PATHS } from '@src/lib/routePaths'
import { Link } from 'react-router-dom'

export function HomeWorkspace({
  controller,
  header,
}: {
  controller: ReturnType<typeof createHomeWorkspace>
  header: ReactNode
}) {
  useSignals()
  useLayoutEffect(() => controller.connect(), [controller])
  const screen = controller.screen.value
  if (!screen)
    return (
      <>
        {header}
        <p role="status">No compatible Workspace is available.</p>
      </>
    )
  if (screen.kind === 'empty')
    return (
      <ArrangeBarProvider>
        <WorkspaceSelectionContext.Provider value={undefined}>
          {header}
        </WorkspaceSelectionContext.Provider>
        <main className="grid flex-1 place-items-center">
          <Link
            replace
            to={PATHS.HOME}
            className={getActionButtonClasses({ variant: 'primary' })}
          >
            Open Home
          </Link>
        </main>
      </ArrangeBarProvider>
    )
  const { arrangement, tabId, selection } = screen
  const { workspace } = selection
  const layout = arrangement?.get() ?? workspace.layout
  return (
    <ArrangeBarProvider>
      <WorkspaceSelectionContext.Provider value={selection}>
        {header}
      </WorkspaceSelectionContext.Provider>
      <main aria-label="Home" className="isolate flex min-h-0 flex-1 flex-col">
        <WorkspaceHost
          key={JSON.stringify([tabId, workspace.id])}
          context={{
            scope: 'global',
          }}
          areas={controller.areas.value}
          tabs={controller.tabs.value}
          selection={controller.tabs.value.selection}
          companions={controller.companions.value}
          arrangement={arrangement}
          layout={layout}
          update={(next) => {
            arrangement?.set(next)
          }}
        />
      </main>
    </ArrangeBarProvider>
  )
}
