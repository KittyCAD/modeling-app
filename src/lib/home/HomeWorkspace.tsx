import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { homeAreaContent } from '@src/lib/home/registry'
import type { createHomeWorkspace } from '@src/lib/home/workspace'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, type ReactNode } from 'react'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { PATHS } from '@src/lib/routePaths'
import { Link } from 'react-router-dom'

export function HomeWorkspace({
  controller,
  header,
  welcome,
  children,
}: {
  controller: ReturnType<typeof createHomeWorkspace>
  header: ReactNode
  welcome: ReactNode
  children: ReactNode
}) {
  useSignals()
  useLayoutEffect(() => controller.connect(), [controller])
  const screen = controller.screen.value
  if (!screen) return <p role="status">No compatible Workspace is available.</p>
  if (screen.kind === 'empty')
    return (
      <>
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
      </>
    )
  const { arrangement, tabId, selection } = screen
  const { workspace } = selection
  const layout = arrangement?.get() ?? workspace.layout
  return (
    <>
      <WorkspaceSelectionContext.Provider value={selection}>
        {header}
      </WorkspaceSelectionContext.Provider>
      <main className="isolate flex min-h-0 flex-1 flex-col">
        <WorkspaceHost
          key={JSON.stringify([tabId, workspace.id])}
          context={{
            scope: 'global',
            content: homeAreaContent(welcome, children),
          }}
          areas={controller.areas.value}
          selection={controller.tabs.value.selection}
          companions={controller.companions.value}
          arrangement={arrangement}
          layout={layout}
          update={(next) => {
            arrangement?.set(next)
          }}
        />
      </main>
    </>
  )
}
