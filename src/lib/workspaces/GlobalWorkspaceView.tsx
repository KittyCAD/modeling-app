import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import type { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'
import { useSignals } from '@preact/signals-react/runtime'
import { ScopeLabel } from '@src/lib/statusBar/StatusBar'
import { selectedResource } from '@src/lib/workspaces/tabs'
import type { WorkspaceShellInputs } from '@src/lib/workspaces/registry/shellInputs'
import type { WorkspaceController } from '@src/lib/workspaces/registry/tabScopes'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { PATHS } from '@src/lib/navigation/paths'
import { Link } from '@src/lib/navigation/NavigationView'

export function globalWorkspaceController(
  controller: ReturnType<typeof createGlobalWorkspace>,
  inputs: WorkspaceShellInputs
): WorkspaceController {
  return {
    connect: controller.connect,
    read() {
      const screen = controller.screen.value
      const view = screen?.kind === 'workspace' ? screen : undefined
      const resource = selectedResource(controller.tabs)
      return {
        header: {
          selection: view?.selection,
          workspace:
            view?.tabId && view.arrangement
              ? {
                  tabId: view.tabId,
                  arrangement: view.arrangement,
                  areas: controller.areas.value,
                  companions: controller.companions.value,
                }
              : undefined,
          scopes: view ? ['global'] : [],
          leading: view
            ? [
                {
                  id: 'global-context',
                  arrangement: {
                    label: resource?.label ?? 'Global',
                    icon: 'globe',
                  },
                  component: () => <ScopeLabel resource={resource?.label} />,
                },
              ]
            : [],
        },
        // Home and projects must share one selection signal to animate between them.
        content: (
          <GlobalWorkspace controller={controller} tabs={inputs.tabs.value} />
        ),
      }
    },
  }
}

function GlobalWorkspace({
  controller,
  tabs,
}: {
  controller: ReturnType<typeof createGlobalWorkspace>
  tabs: WorkspaceShellInputs['tabs']['value']
}) {
  useSignals()
  const screen = controller.screen.value
  if (!screen) return <p role="status">No compatible Workspace is available.</p>
  if (screen.kind === 'loading') return <p role="status">Loading workspace…</p>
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
        tabs={tabs}
        selection={tabs?.selection}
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
