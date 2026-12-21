import {
  computed,
  effect,
  type ReadonlySignal,
  signal,
} from '@preact/signals-core'
import { libraryView } from '@src/lib/home/libraryView'
import { PATHS } from '@src/lib/routePaths'
import { createArrangement, type Workspace } from '@src/lib/workspaces/layout'
import { removeArea } from '@src/lib/workspaces/layoutEdits'
import {
  type WorkspaceCandidate,
  workspaceChoices,
} from '@src/lib/workspaces/matching'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import {
  type createWorkspaceTabs,
  workspaceTabId,
} from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/registry/contracts/router'

function librariesLayout(
  workspace: Workspace,
  homebaseEnabled: boolean
): Workspace {
  if (homebaseEnabled || workspace.id !== 'home') {
    return workspace
  }
  return {
    ...workspace,
    layout: removeArea(workspace.layout, 'interface'),
  }
}

/** Home and API share a global Tab. Library and sort parameters survive a picker change. */
export function createHomeWorkspace({
  tabs,
  router,
  definitions,
  areas,
  companions,
  homebase,
}: {
  tabs: ReadonlySignal<ReturnType<typeof createWorkspaceTabs>>
  router: ReadonlySignal<Pick<RouterRegistryService, 'location' | 'navigate'>>
  definitions: ReadonlySignal<readonly WorkspaceCandidate[]>
  companions: ReadonlySignal<readonly Companion[]>
  areas: ReadonlySignal<readonly AreaContribution[]>
  homebase: ReadonlySignal<boolean>
}) {
  const localSearch = signal('')
  const search = computed(() => {
    const store = tabs.value
    const tab = store.items.value.find(
      (item) => item.id === store.activeId.value
    )
    return tab?.scope === 'global' ? tab.query : localSearch
  })
  const hasComposer = computed(() =>
    areas.value.some(
      (area) => area.scope === 'global' && area.id === 'home.composer'
    )
  )
  const defaultWorkspace = computed(() =>
    homebase.value && hasComposer.value ? 'home.composer' : 'home'
  )
  const route = computed(() => {
    const location = router.value.location.value
    const requested =
      new URLSearchParams(location.search).get('workspace') ??
      (location.pathname.startsWith(PATHS.LIBRARY + '/')
        ? 'home'
        : defaultWorkspace.value)
    const store = tabs.value
    const choices = workspaceChoices(
      requested === libraryView.id
        ? definitions.value.map((candidate) =>
            candidate.workspace.id === 'home'
              ? { workspace: libraryView }
              : candidate
          )
        : definitions.value,
      { tab: { scope: 'global' } },
      requested,
      store.retainedDefinition(
        workspaceTabId(location.state, location.key) ?? store.activeId.peek(),
        requested
      )
    )
    return {
      location,
      empty: location.state?.emptyWorkspace === true,
      ...choices,
    }
  })
  function connect() {
    const disconnect = effect(() =>
      tabs.value?.connectSelection(() => {
        const view = screen.value
        if (view?.kind !== 'workspace' || !view.tabId || !view.arrangement)
          return
        return {
          ...view.selection,
          tabId: view.tabId,
          arrangement: view.arrangement,
        }
      })
    )
    const stop = effect(() => {
      const store = tabs.value
      const { location, workspace, empty } = route.value
      if (empty) return store.visitEmpty()
      const { pathname, search, state, key } = location
      if (pathname !== PATHS.HOME && !pathname.startsWith(PATHS.LIBRARY + '/'))
        return
      const id = workspaceTabId(state, key)
      const href = pathname + search
      store.visitHome(href, id, key, workspace?.label)
    })
    return () => {
      stop()
      disconnect()
    }
  }
  const screen = computed(() => {
    const store = tabs.value
    const { location, empty, workspace, options } = route.value
    if (!workspace) return
    if (empty) return { kind: 'empty' as const }
    const tabId = store.activeId.value
    const arrangement = tabId
      ? store.arrangement(tabId, workspace.id, () =>
          createArrangement(
            librariesLayout(workspace, homebase.value),
            undefined,
            undefined,
            () => areas.value
          )
        )
      : undefined
    const select = (next: string, areaId?: string) => {
      const params = new URLSearchParams(location.search)
      if (next === defaultWorkspace.peek()) params.delete('workspace')
      else params.set('workspace', next)
      const pathname = next === 'home.composer' ? PATHS.HOME : location.pathname
      const search = params.toString()
      const href = search ? pathname + '?' + search : pathname
      return router.value.navigate(
        { ...location, pathname, search },
        {
          state: {
            ...location.state,
            workspaceTabId: tabId,
            revealArea: areaId ? store.requestArea(href, areaId) : undefined,
          },
        }
      )
    }
    return {
      kind: 'workspace' as const,
      tabId,
      arrangement,
      selection: {
        workspace,
        options,
        select,
      },
    }
  })
  return {
    connect,
    screen,
    areas,
    companions,
    tabs,
    get query() {
      return search.value.value
    },
    setQuery: (next: string) => {
      search.peek().value = next
    },
  }
}
