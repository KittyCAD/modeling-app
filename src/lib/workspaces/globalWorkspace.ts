import { selectionEntry } from '@src/lib/navigation/selection'
import { shellAddress } from '@src/lib/navigation/selection'
import { area, designLayout, libraryView } from '@src/lib/workspaces/presets'
import { globalWorkspaceOptions } from '@src/lib/workspaces/matching'
import {
  settingsLink,
  inSettings,
  withoutSettings,
} from '@src/lib/settings/navigation'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { PATHS } from '@src/lib/routePaths'
import { createArrangement, type Workspace } from '@src/lib/workspaces/layout'
import {
  workspaceChoices,
  type WorkspaceCandidate,
} from '@src/lib/workspaces/matching'
import type {
  AreaContribution,
  Navigation,
} from '@src/lib/workspaces/registry/contract'
import {
  isDesignDraft,
  workspaceTabId,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'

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
export function createGlobalWorkspace({
  tabs,
  router,
  definitions,
  areas,
  companions,
  homebase,
  navigation,
}: {
  tabs: ReadonlySignal<ReturnType<typeof createWorkspaceTabs>>
  router: ReadonlySignal<Pick<RouterRegistryService, 'selection' | 'navigate'>>
  definitions: ReadonlySignal<readonly WorkspaceCandidate[]>
  companions: ReadonlySignal<readonly Companion[]>
  areas: ReadonlySignal<readonly AreaContribution[]>
  navigation: ReadonlySignal<readonly Navigation[]>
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
    const entry = withoutSettings(selectionEntry(router.value.selection.value))
    const shell = shellAddress(entry.pathname)
    const location =
      shell.dialog === PATHS.TELEMETRY
        ? { ...entry, pathname: shell.base }
        : entry
    const params = new URLSearchParams(location.search)
    const home = location.pathname === PATHS.HOME
    const matches = home
      ? navigation.value.flatMap((reader) => {
          if (reader.kind !== 'global') return []
          const resource = reader.read(params)
          return resource ? [resource] : []
        })
      : []
    const unavailable =
      matches.length > 1
        ? 'Multiple providers match this address.'
        : home && params.has('job') && !matches.length
          ? 'This job is unavailable. Manufacturing is disabled.'
          : undefined
    const resource = unavailable
      ? {
          kind: 'unavailable',
          label: 'Unavailable resource',
          id: null,
          defaultWorkspace: defaultWorkspace.value,
        }
      : matches[0]
    const requested = params.get('workspace') ?? resource?.defaultWorkspace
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
      entryKey:
        home || location.pathname.startsWith(PATHS.LIBRARY + '/')
          ? location.key
          : undefined,
      resource,
      unavailable,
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
          entryKey: route.value.entryKey,
          tabId: view.tabId,
          arrangement: view.arrangement,
        }
      })
    )
    const stop = effect(() => {
      const store = tabs.value
      const { location, workspace, empty, resource, entryKey } = route.value
      if (!entryKey) return
      if (empty) return store.visitEmpty()
      const { pathname, search, state, key } = location
      const id = workspaceTabId(state, key)
      const href = pathname + search
      store.visitHome(
        href,
        id,
        key,
        resource?.label ?? workspace?.label,
        workspace?.id === 'design' && state?.designDraft === true,
        resource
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
    // The outgoing Home can still be mounted when a project commits. Never mount a new composer for that project.
    if (!route.value.entryKey || !workspace) return
    if (empty) return { kind: 'empty' as const }
    const tabId = store.activeId.value
    const designDraft =
      workspace.id === 'design' && location.state?.designDraft === true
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
              librariesLayout(workspace, homebase.value),
              undefined,
              undefined,
              () => areas.value
            )
          }
        )
      : undefined
    const select = (next: string, areaId?: string) => {
      const params = new URLSearchParams(location.search)
      const replace = inSettings(selectionEntry(router.value.selection.peek()))
      const pathname =
        next === 'home.dashboard' ? PATHS.HOME : location.pathname
      if (
        (!route.peek().resource && next === defaultWorkspace.peek()) ||
        (next === libraryView.id && pathname.startsWith(PATHS.LIBRARY + '/'))
      )
        params.delete('workspace')
      else params.set('workspace', next)
      const search = params.toString()
      const href = search ? pathname + '?' + search : pathname
      return router.value.navigate(
        { ...location, pathname, search },
        {
          replace,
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
      unavailable: route.value.unavailable,
      tabId,
      arrangement,
      selection: {
        workspace,
        options: globalWorkspaceOptions(
          options.map((workspace) => ({ workspace }))
        ),
        settings: settingsLink(selectionEntry(router.value.selection.value), {
          tab: 'user',
          target: 'workspaces',
        }),
        arrangement,
        select,
        // A fresh chat in another Tab owns the only unassigned prompt.
        returnTo: designDraft
          ? {
              available: () => !store.items.value.some(isDesignDraft),
              select: () => select('design'),
            }
          : undefined,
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
