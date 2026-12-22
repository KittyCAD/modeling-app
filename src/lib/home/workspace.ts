import { designLayout, libraryView } from '@src/lib/workspaces/presets'
import { globalWorkspaceOptions } from '@src/lib/workspaces/matching'
import { workspaceSettingsHref } from '@src/lib/workspaces/WorkspacePicker'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { PATHS } from '@src/lib/routePaths'
import { createArrangement } from '@src/lib/workspaces/layout'
import {
  workspaceChoices,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import type { AreaContribution } from '@src/lib/workspaces/registry/contract'
import {
  isDesignDraft,
  selectedTab,
  workspaceTabId,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/registry/contracts/router'

export function hasHomeComposer(areas: readonly AreaContribution[]) {
  return areas.some(
    (area) => area.scope === 'global' && area.id === 'home.composer'
  )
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
  const defaultWorkspace = computed(() =>
    homebase.value && hasHomeComposer(areas.value)
      ? 'home.dashboard'
      : libraryView.id
  )
  const route = computed(() => {
    const location = router.value.location.value
    const requested =
      new URLSearchParams(location.search).get('workspace') ?? undefined
    const store = tabs.value
    // Older library links used the retired "home" workspace.
    const preferred =
      location.pathname.startsWith(PATHS.LIBRARY + '/') &&
      (!requested || requested === 'home')
        ? libraryView.id
        : (requested ?? defaultWorkspace.value)
    const choices = workspaceChoices(
      definitions.value,
      { tab: { scope: 'global' } },
      preferred,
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
      store.visitHome(
        href,
        id,
        key,
        workspace?.label,
        workspace?.id === 'design' && state?.designDraft === true
      )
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
    const settingsTab =
      location.pathname === PATHS.HOME_SETTINGS ? selectedTab(store) : undefined
    const designDraft =
      workspace.id === 'design' &&
      (location.state?.designDraft === true ||
        (settingsTab !== undefined && isDesignDraft(settingsTab)))
    const arrangement = tabId
      ? store.arrangement(
          tabId,
          designDraft ? 'design.draft' : workspace.id,
          () => {
            // The chat starter belongs only to this Tab. It must never overwrite
            // the user's regular unbound Design layout.
            if (designDraft)
              return createArrangement(
                { ...workspace, layout: designLayout('draft') },
                undefined,
                { getItem: () => null, setItem: () => {} },
                () => areas.value
              )
            return createArrangement(
              workspace,
              undefined,
              undefined,
              () => areas.value
            )
          }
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
            designDraft: designDraft && next === 'design',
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
