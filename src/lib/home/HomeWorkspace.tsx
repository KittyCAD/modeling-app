import { homeAreaContent } from '@src/lib/home/registry'
import type { createHomeWorkspace } from '@src/lib/home/workspace'
import { useSignals } from '@preact/signals-react/runtime'
import { useLayoutEffect, type ReactNode } from 'react'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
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
  if (!screen)
    return (
      <>
        {header}
        <div className="overflow-y-auto max-lg:grid-rows-[auto_auto_max-content] [@media(max-height:640px)]:lg:grid-rows-[auto_max-content] self-stretch w-full flex-1 home-layout max-w-4xl lg:max-w-5xl xl:max-w-7xl px-4 mx-auto mt-8 lg:mt-24 lg:px-0">
          {welcome}
          {children}
        </div>
      </>
    )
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
            className="rounded px-3 py-2 text-sm hover:bg-3"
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
      <main className="isolate min-h-0 flex-1">
        <WorkspaceHost
          key={JSON.stringify([tabId, workspace.id])}
          context={{
            scope: 'global',
            content: homeAreaContent(welcome, children),
          }}
          areas={controller.areas.value}
          layout={layout}
          update={(next) => {
            arrangement?.set(next)
          }}
        />
      </main>
    </>
  )
}
