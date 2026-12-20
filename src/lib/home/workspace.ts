import type { Companion } from '@src/lib/workspaces/registry/companions'
import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { PATHS } from '@src/lib/routePaths'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import { openLayout } from '@src/lib/workspaces/automation'
import toast from 'react-hot-toast'
import {
  workspaceChoices,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import {
  workspaceTabId,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/registry/contracts/router'

/** Home and API share a global Tab. Library and sort parameters survive a picker change. */
export function createHomeWorkspace({
  tabs,
  router,
  definitions,
  areas,
  companions,
}: {
  tabs: ReadonlySignal<ReturnType<typeof createWorkspaceTabs>>
  router: ReadonlySignal<Pick<RouterRegistryService, 'location' | 'navigate'>>
  definitions: ReadonlySignal<readonly WorkspaceCandidate[]>
  companions: ReadonlySignal<readonly Companion[]>
  areas: ReadonlySignal<readonly AreaContribution[]>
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
  const route = computed(() => {
    const location = router.value.location.value
    const requested =
      new URLSearchParams(location.search).get('workspace') ??
      (location.pathname.startsWith(PATHS.LIBRARY + '/') || !hasComposer.value
        ? 'home'
        : 'home.composer')
    const store = tabs.value
    const choices = workspaceChoices(
      definitions.value,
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
      const request = state?.revealArea
      if (
        !workspace ||
        !id ||
        store.activeId.peek() !== id ||
        request?.href !== href ||
        !store.consumeAreaRequest(request.requestId)
      )
        return
      const area = areas
        .peek()
        .find(
          (item) =>
            item.id === request.areaId &&
            (item.scope === 'global' || !!item.pinnable)
        )
      if (!area) return
      const arrangement = store.arrangement(id, workspace.id, () =>
        createArrangement(workspace, undefined, undefined, () => areas.value)
      )
      const root = arrangement.get()
      const opened = openLayout(root, area)
      if (opened instanceof Error) {
        toast.error(opened.message)
        return
      }
      if (opened !== root) arrangement.set(opened)
      const placement = leaves(opened).find(
        (item) => item.areaId === area.id && !item.collapsed
      )
      if (placement) arrangement.revealPlacement(placement.id)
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
          createArrangement(workspace, undefined, undefined, () => areas.value)
        )
      : undefined
    const select = (next: string) => {
      const params = new URLSearchParams(location.search)
      if (next === 'home.composer') params.delete('workspace')
      else params.set('workspace', next)
      return router.value.navigate(
        {
          ...location,
          pathname: next === 'home.composer' ? PATHS.HOME : location.pathname,
          search: params.toString(),
        },
        { state: { ...location.state, workspaceTabId: tabId } }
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
