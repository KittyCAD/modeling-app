import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { ActionButton } from '@src/components/ActionButton'
import type { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, type ReactNode } from 'react'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { PATHS } from '@src/lib/routePaths'
import { Link } from 'react-router-dom'

export function HomeWorkspace({
  controller,
  header,
}: {
  controller: ReturnType<typeof homeWorkspaceFor>
  header: ReactNode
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
  const prompt = controller.startupPrompt.value
  return (
    <>
      <WorkspaceSelectionContext.Provider value={selection}>
        {header}
      </WorkspaceSelectionContext.Provider>
      <main
        aria-label="Home"
        className="relative isolate flex min-h-0 flex-1 flex-col"
      >
        {workspace.id === 'home.dashboard' &&
          prompt &&
          prompt.tabId === tabId && (
            <section
              aria-label="Startup workspace"
              className="app-toast absolute inset-x-3 top-3 z-40 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap gap-x-4 gap-y-2 pl-4"
            >
              <span role="status" className="text-sm font-medium">
                Make Home your startup workspace?
              </span>
              <div className="ml-auto flex items-center gap-2">
                <ActionButton
                  Element="button"
                  variant="ghost"
                  size="sm"
                  onClick={prompt.dismiss}
                >
                  Not now
                </ActionButton>
                <ActionButton
                  Element="button"
                  variant="accent"
                  size="sm"
                  onClick={prompt.makeDefault}
                >
                  Make default
                </ActionButton>
                <ActionButton
                  Element="button"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  iconStart={{ icon: 'close' }}
                  aria-label="Dismiss startup workspace prompt"
                  onClick={prompt.dismiss}
                />
              </div>
            </section>
          )}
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
    </>
  )
}
