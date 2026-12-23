import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import type { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect } from 'react'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { PATHS } from '@src/lib/navigation/paths'
import { Link } from '@src/lib/navigation/NavigationView'

export function GlobalWorkspace({
  controller,
}: {
  controller: ReturnType<typeof createGlobalWorkspace>
}) {
  useSignals()
  useLayoutEffect(() => controller.connect(), [controller])
  const screen = controller.screen.value
  if (!screen) return <p role="status">No compatible Workspace is available.</p>
  if (screen.kind === 'empty')
    return (
      <main className="grid flex-1 place-items-center">
        <Link
          replace
          to={PATHS.HOME}
          className={getActionButtonClasses({ variant: 'primary' })}
        >
          Open Home
        </Link>
      </main>
    )
  if (screen.unavailable)
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4">
        <p role="status">{screen.unavailable}</p>
        <Link
          to={PATHS.HOME}
          className={getActionButtonClasses({ variant: 'primary' })}
        >
          Open Home
        </Link>
      </main>
    )
  const { arrangement, tabId, selection } = screen
  const { workspace } = selection
  const layout = arrangement?.get() ?? workspace.layout
  return (
    <main
      data-workspace-scope="global"
      aria-label={workspace.label}
      className="isolate flex min-h-0 flex-1 flex-col"
    >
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
  )
}
