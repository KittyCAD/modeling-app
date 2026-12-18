import { homeAreaContent } from '@src/lib/home/registry'
import { useSignals } from '@preact/signals-react/runtime'
import type { Registry } from 'plankton'
import { useLayoutEffect, type ReactNode } from 'react'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { WorkspaceSelectionContext } from '@src/lib/workspaces/WorkspacePicker'
import { routerService } from '@src/registry/contracts/router'
import { createArrangement } from '@src/lib/workspaces/layout'
import {
  matchesWorkspace,
  resolveWorkspace,
} from '@src/lib/workspaces/matching'
import { PATHS } from '@src/lib/routePaths'
import { Link } from 'react-router-dom'
import { workspaceTabId } from '@src/lib/workspaces/tabs'
export function HomeWorkspace({
  registry,
  header,
  welcome,
  children,
}: {
  registry: Registry
  header: ReactNode
  welcome: ReactNode
  children: ReactNode
}) {
  useSignals()
  const tabs = registry.optional(workspaceTabsService)
  const location = registry.required(routerService).location.value

  const context = { tab: { scope: 'global' as const } }
  const candidates = registry
    .observe(workspaceDefinitionsFacet)
    .value.filter((candidate) => matchesWorkspace(candidate, context))
  const params = new URLSearchParams(location.search)
  const workspace = resolveWorkspace(
    candidates,
    context,
    params.get('workspace') ?? undefined
  )
  const empty = location.state?.emptyWorkspace === true
  const href = location.pathname + location.search
  const id = workspaceTabId(location.state, location.key)
  useLayoutEffect(() => {
    if (!tabs) return
    if (empty) return tabs.visitEmpty()
    if (
      !(
        location.pathname === PATHS.HOME ||
        location.pathname.startsWith(PATHS.LIBRARY + '/')
      )
    )
      return
    tabs.visitHome(href, id, location.key, workspace?.label)
  }, [tabs, empty, href, id, location.pathname, location.key, workspace?.label])
  if (!tabs || !workspace)
    return (
      <>
        {header}
        <div className="overflow-y-auto max-lg:grid-rows-[auto_auto_max-content] [@media(max-height:640px)]:lg:grid-rows-[auto_max-content] self-stretch w-full flex-1 home-layout max-w-4xl lg:max-w-5xl xl:max-w-7xl px-4 mx-auto mt-8 lg:mt-24 lg:px-0">
          {welcome}
          {children}
        </div>
      </>
    )
  if (empty)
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
  const tabId = tabs.activeId.value
  const areas = registry.observe(workspaceAreasFacet).value
  const arrangement = tabId
    ? tabs.arrangement(tabId, workspace.id, () =>
        createArrangement(workspace, undefined, undefined, () =>
          registry.get(workspaceAreasFacet)
        )
      )
    : undefined
  const layout = arrangement?.get() ?? workspace.layout
  const select = (next: string) => {
    if (next === 'home') params.delete('workspace')
    else params.set('workspace', next)
    return registry
      .required(routerService)
      .navigate(
        { ...location, search: params.toString() },
        { state: { ...location.state, workspaceTabId: tabId } }
      )
  }
  return (
    <>
      <WorkspaceSelectionContext.Provider
        value={{
          workspace,
          options: candidates.map((candidate) => candidate.workspace),
          select,
        }}
      >
        {header}
      </WorkspaceSelectionContext.Provider>
      <main className="isolate min-h-0 flex-1">
        <WorkspaceHost
          key={JSON.stringify([tabId, workspace.id])}
          context={{
            scope: 'global',
            content: homeAreaContent(welcome, children),
          }}
          areas={areas}
          layout={layout}
          update={(next) => {
            arrangement?.set(next)
          }}
        />
      </main>
    </>
  )
}
