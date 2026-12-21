import type { NavigateFunction } from 'react-router-dom'
import { reportRejection } from '@src/lib/trap'
import { PATHS } from '@src/lib/routePaths'
import {
  newWorkspaceTabHistory,
  workspaceTabHistory,
  type createWorkspaceTabs,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'

type Tabs = ReturnType<typeof createWorkspaceTabs>
type Destination = WorkspaceTab | 'new' | 'empty'

export function canAnimateTabs() {
  return (
    typeof document !== 'undefined' &&
    !document.documentElement.hasAttribute('data-reduce-motion') &&
    typeof document.startViewTransition === 'function' &&
    CSS.supports('selector(:active-view-transition-type(tab-next))') &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

export async function transitionTab(
  tabs: Tabs | undefined,
  destination: Destination,
  navigate: () => void | Promise<void>
) {
  if (!tabs || !canAnimateTabs()) return navigate()

  const items = tabs.items.peek()
  const active = tabs.activeId.peek()
  const groups = tabs.groups.peek()
  const from = groups.findIndex(({ tab }) => tab.id === active)
  const to =
    destination === 'new'
      ? groups.length
      : destination === 'empty'
        ? -1
        : groups.findIndex(({ members }) => members.includes(destination))
  if (from === to || (typeof destination !== 'string' && to < 0))
    return navigate()

  // A new project or file tab gets its ID from the route's location key.
  const arrived = (id: string | undefined) =>
    destination === 'new'
      ? !!id && !items.some((tab) => tab.id === id)
      : id === (destination === 'empty' ? undefined : destination.id)

  let navigation: Promise<void> | undefined
  const transition = document.startViewTransition({
    types: [to > from ? 'tab-next' : 'tab-previous'],
    async update() {
      // The router can resolve before the destination's layout effect runs.
      // Release the snapshot on slow loads without ending the navigation early.
      const ready = Promise.withResolvers<boolean>()
      const unsubscribe = tabs.activeId.subscribe((id) => {
        if (id !== active) ready.resolve(arrived(id))
      })
      const timeout = setTimeout(() => ready.resolve(false), 150)
      try {
        navigation = Promise.resolve().then(navigate)
        void navigation.catch(() => ready.resolve(false))
        if (!(await ready.promise) || !arrived(tabs.activeId.peek()))
          transition.skipTransition()
      } finally {
        clearTimeout(timeout)
        unsubscribe()
      }
    },
  })
  // A skipped snapshot rejects ready even when navigation succeeds.
  void transition.ready.catch((error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError'))
      reportRejection(error)
  })
  // Callers such as closeTab must wait for navigation and see any failure.
  await transition.updateCallbackDone
  return navigation
}

export function openNewTab(
  tabs: Tabs | undefined,
  navigate: NavigateFunction,
  href: string
) {
  return transitionTab(tabs, 'new', () =>
    navigate(href, { state: newWorkspaceTabHistory })
  )
}

export function openHomeTab(
  tabs: Tabs | undefined,
  navigate: NavigateFunction,
  workspace: string,
  areaId?: string,
  params?: Record<string, string>
) {
  const existing = areaId
    ? tabs?.items.peek().find((tab) => {
        if (tab.scope !== 'global') return false
        const [path, query] = tab.href.split('?')
        return (
          path === PATHS.HOME &&
          new URLSearchParams(query).get('workspace') === workspace
        )
      })
    : undefined
  const search = new URLSearchParams(existing?.href.split('?')[1])
  search.set('workspace', workspace)
  // One-shot actions belong to this navigation. Keep the selected setup guide.
  search.delete('action')
  for (const [key, value] of Object.entries(params ?? {}))
    search.set(key, value)
  const href = `${PATHS.HOME}?${search}`
  const state = workspaceTabHistory(
    existing?.id ?? 'home:' + crypto.randomUUID()
  )
  return transitionTab(tabs, existing ?? 'new', () =>
    navigate(href, {
      state:
        areaId && tabs
          ? { ...state, revealArea: tabs.requestArea(href, areaId) }
          : state,
    })
  )
}
