import { area, libraryView } from '@src/lib/workspaces/presets'
import { globalWorkspaceOptions } from '@src/lib/workspaces/matching'
import { workspaceSettingsHref } from '@src/lib/workspaces/WorkspacePicker'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { PATHS } from '@src/lib/routePaths'
import { createArrangement, type Workspace } from '@src/lib/workspaces/layout'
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

/** Without homebase, Libraries keeps the classic Welcome + Libraries split. */
function librariesLayout(
  workspace: Workspace,
  homebaseEnabled: boolean
): Workspace {
  if (homebaseEnabled || workspace.id !== libraryView.id) {
    return workspace
  }
  return {
    ...workspace,
    defaultVersion: 2,
    layout: {
      kind: 'split',
      id: 'home',
      direction: 'horizontal',
      sizes: [26, 74],
      children: [
        area('home.welcome', 'global'),
        area('home.libraries', 'global'),
      ],
    },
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
  const hasComposer = computed(() =>
    areas.value.some(
      (area) => area.scope === 'global' && area.id === 'home.composer'
    )
  )
  const defaultWorkspace = computed(() =>
    homebase.value && hasComposer.value ? 'home.dashboard' : libraryView.id
  )
  const route = computed(() => {
    const location = router.value.location.value
    const requested =
      new URLSearchParams(location.search).get('workspace') ?? undefined
    const store = tabs.value
    const defaultToLibraries =
      location.pathname.startsWith(PATHS.LIBRARY + '/') ||
      (!requested && defaultWorkspace.value === libraryView.id)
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
      const inSettings = location.pathname.endsWith(PATHS.SETTINGS)
      if (inSettings) params.delete('tab')
      const pathname =
        next === 'home.dashboard'
          ? PATHS.HOME
          : location.pathname.replace(/\/settings$/, '')
      if (
        next === defaultWorkspace.peek() ||
        (next === libraryView.id && pathname.startsWith(PATHS.LIBRARY + '/'))
      )
        params.delete('workspace')
      else params.set('workspace', next)
      const search = params.toString()
      const href = search ? pathname + '?' + search : pathname
      return router.value.navigate(
        { ...location, pathname, search },
        {
          replace: inSettings,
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
  }
}
