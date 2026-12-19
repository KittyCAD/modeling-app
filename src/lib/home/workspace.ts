import { openLayout } from '@src/lib/workspaces/automation'
import { leaves } from '@src/lib/workspaces/layout'
import { libraryView } from '@src/lib/workspaces/presets'
import { globalWorkspaceOptions } from '@src/lib/workspaces/matching'
import { workspaceSettingsHref } from '@src/lib/workspaces/WorkspacePicker'
import toast from 'react-hot-toast'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { PATHS } from '@src/lib/routePaths'
import { createArrangement } from '@src/lib/workspaces/layout'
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
      new URLSearchParams(location.search).get('workspace') ?? undefined
    const store = tabs.value
    const defaultToLibraries =
      location.pathname.startsWith(PATHS.LIBRARY + '/') ||
      (!requested && !hasComposer.value)
    const candidates =
      defaultToLibraries || requested === libraryView.id
        ? [{ workspace: libraryView }, ...definitions.value]
        : definitions.value
    const choices = workspaceChoices(
      candidates,
      { tab: { scope: 'global' } },
      requested ?? (defaultToLibraries ? libraryView.id : 'home.dashboard'),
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
        .find((item) => item.scope === 'global' && item.id === request.areaId)
      if (!area) {
        toast.error('This area isn’t available in the current workspace.')
        return
      }
      const current = store.arrangement(id, workspace.id, () =>
        createArrangement(workspace, undefined, undefined, () => areas.value)
      )
      const root = current.get()
      const next = openLayout(root, area)
      if (next instanceof Error) {
        toast.error(next.message)
        return
      }
      if (next !== root) current.set(next)
      const target = leaves(next).find(
        (item) => item.areaId === area.id && !item.collapsed
      )
      if (target) current.revealPlacement(target.id)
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
      const inSettings = location.pathname.endsWith(PATHS.SETTINGS)
      if (inSettings) params.delete('tab')
      const pathname =
        next === 'home.dashboard'
          ? PATHS.HOME
          : location.pathname.replace(/\/settings$/, '')
      if (
        next === 'home.dashboard' ||
        (next === libraryView.id && pathname.startsWith(PATHS.LIBRARY + '/'))
      )
        params.delete('workspace')
      else params.set('workspace', next)
      return router.value.navigate(
        { pathname, search: params.toString() },
        {
          replace: inSettings,
          state: { ...location.state, workspaceTabId: tabId },
        }
      )
    }
    return {
      kind: 'workspace' as const,
      tabId,
      arrangement,
      selection: {
        workspace,
        options: globalWorkspaceOptions(
          options.map((workspace) => ({ workspace }))
        ),
        settingsHref: workspaceSettingsHref(location),
        arrangement,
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
