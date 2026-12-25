import { dialogs, buildDialogReturnUrl, PATHS } from '@src/lib/navigation/paths'
import { resolveGlobalResource } from '@src/lib/workspaces/globalNavigation'
import { selectionEntry, shellAddress } from '@src/lib/navigation/selection'
import { designLayout } from '@src/lib/workspaces/presets'
import { globalWorkspaceOptions } from '@src/lib/workspaces/matching'
import {
  settingsLink,
  inSettings,
  withoutSettings,
} from '@src/lib/settings/navigation'
import type { Companion } from '@src/lib/workspaces/registry/companions'
import { computed, effect, type ReadonlySignal } from '@preact/signals-core'
import { createArrangement } from '@src/lib/workspaces/layout'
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

/** Home and API share a global Tab. Library and sort parameters survive a picker change. */
export function createGlobalWorkspace({
  tabs,
  router,
  definitions,
  areas,
  companions,
  defaultWorkspace,
  navigation,
  retainedQuery,
}: {
  retainedQuery: (search: string) => URLSearchParams
  tabs: ReturnType<typeof createWorkspaceTabs>
  router: ReadonlySignal<Pick<RouterRegistryService, 'selection' | 'navigate'>>
  definitions: ReadonlySignal<readonly WorkspaceCandidate[]>
  companions: ReadonlySignal<readonly Companion[]>
  areas: ReadonlySignal<readonly AreaContribution[]>
  navigation: ReadonlySignal<readonly Navigation[]>
  defaultWorkspace: ReadonlySignal<string | undefined>
}) {
  const route = computed(() => {
    const entry = withoutSettings(selectionEntry(router.value.selection.value))
    const shell = shellAddress(entry.pathname, entry.search)
    const location =
      shell.dialog === dialogs.telemetry
        ? {
            ...entry,
            search: buildDialogReturnUrl('', dialogs.telemetry, entry.search),
          }
        : entry
    const params = new URLSearchParams(location.search)
    const home = location.pathname === PATHS.HOME
    const resource = home
      ? resolveGlobalResource(
          params,
          navigation.value,
          () => defaultWorkspace.value,
          (id) => definitions.value.some(({ workspace }) => workspace.id === id)
        )
      : undefined
    const requested = params.get('workspace') ?? resource?.defaultWorkspace
    const empty = location.state?.emptyWorkspace === true
    const preferred =
      requested ?? (home && !empty ? defaultWorkspace.value : undefined)
    const pending = home && !empty && preferred === undefined
    const choices = pending
      ? { workspace: undefined, options: [] }
      : workspaceChoices(
          definitions.value,
          { tab: { scope: 'global' } },
          preferred,
          tabs.retainedDefinition(
            workspaceTabId(location.state, location.key) ??
              tabs.activeId.peek(),
            requested
          )
        )
    return {
      location,
      entryKey: home ? location.key : undefined,
      resource,
      unavailable: resource?.problem,
      empty,
      pending,
      ...choices,
    }
  })
  function connect() {
    const disconnect = tabs.connectSelection(() => {
      const view = screen.value
      if (view?.kind !== 'workspace' || !view.tabId || !view.arrangement) return
      return {
        ...view.selection,
        entryKey: route.value.entryKey,
        tabId: view.tabId,
        arrangement: view.arrangement,
      }
    })
    const stop = effect(() => {
      const { location, workspace, empty, resource, entryKey } = route.value
      if (!entryKey || route.value.pending) return
      if (empty) return tabs.visitEmpty()
      const { pathname, search, state, key } = location
      const id = workspaceTabId(state, key)
      // A launch may open a project before its Home entry is ever updated.
      // Only the live entry should carry instructions into the launch handler.
      const query = retainedQuery(search)
      const href = pathname + (query.size ? '?' + query.toString() : '')
      tabs.visitHome(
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
    const { location, empty, workspace, options } = route.value
    // The outgoing Home can still be mounted when a project commits. Never mount a new composer for that project.
    if (!route.value.entryKey) return
    if (route.value.pending) return { kind: 'loading' as const }
    if (empty) return { kind: 'empty' as const }
    if (!workspace) return
    const tabId = tabs.activeId.value
    const designDraft =
      workspace.id === 'design' && location.state?.designDraft === true
    const arrangement = tabId
      ? tabs.arrangement(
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
    const select = (next: string, areaId?: string, onCommit?: () => void) => {
      const params = new URLSearchParams(location.search)
      const replace = inSettings(selectionEntry(router.value.selection.peek()))
      const { pathname } = location
      if (
        next ===
        (route.peek().resource?.defaultWorkspace ?? defaultWorkspace.peek())
      )
        params.delete('workspace')
      else params.set('workspace', next)
      const search = params.toString()
      const href = search ? pathname + '?' + search : pathname
      return router.value.navigate(
        { ...location, pathname, search },
        {
          replace,
          onCommit,
          state: {
            ...location.state,
            designDraft: designDraft && next === 'design',
            workspaceTabId: tabId,
            revealArea: areaId ? tabs.requestArea(href, areaId) : undefined,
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
              available: () => !tabs.items.value.some(isDesignDraft),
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
