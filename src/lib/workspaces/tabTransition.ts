import type { NavigateFunction } from 'react-router-dom'
import { navigateWithTransition } from '@src/lib/workspaces/navigationTransition'
import { PATHS } from '@src/lib/routePaths'
import {
  isDesignDraft,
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

  return navigateWithTransition(
    to > from ? 'tab-next' : 'tab-previous',
    navigate,
    (resolve) =>
      tabs.activeId.subscribe((id) => {
        if (id !== active) resolve(arrived(id))
      }),
    () => arrived(tabs.activeId.peek())
  )
}

export function openNewTab(
  tabs: Tabs | undefined,
  navigate: NavigateFunction,
  href: string,
  state: { newWorkspaceTab: true | 'file' } = newWorkspaceTabHistory
) {
  return transitionTab(tabs, 'new', () => navigate(href, { state }))
}

export function openHomeTab(
  tabs: Tabs | undefined,
  navigate: NavigateFunction,
  target: string | { kind: 'designDraft' },
  areaId?: string,
  params?: Record<string, string>
) {
  const draft = typeof target !== 'string'
  const workspace = draft ? 'design' : target
  const existing = tabs?.items.peek().find((tab) => {
    if (draft) return isDesignDraft(tab)
    if (isDesignDraft(tab)) return false
    if (tab.scope !== 'global') return false
    const [path, query] = tab.href.split('?')
    return (
      path === PATHS.HOME &&
      new URLSearchParams(query).get('workspace') === workspace
    )
  })
  const search = new URLSearchParams(existing?.href.split('?')[1])
  search.set('workspace', workspace)
  // One-shot actions belong to this navigation. Keep the selected setup guide.
  search.delete('action')
  for (const [key, value] of Object.entries(params ?? {}))
    search.set(key, value)
  const href = `${PATHS.HOME}?${search}`
  const id = existing?.id ?? 'home:' + crypto.randomUUID()
  const state = {
    ...workspaceTabHistory(id),
    ...(draft ? { designDraft: true } : {}),
  }
  return transitionTab(tabs, existing ?? 'new', () =>
    navigate(href, {
      state:
        areaId && tabs
          ? { ...state, revealArea: tabs.requestArea(href, areaId) }
          : state,
    })
  )
}
