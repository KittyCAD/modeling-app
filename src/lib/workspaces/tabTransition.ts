import type { Navigate } from '@src/lib/navigation/entry'
import { navigateWithTransition } from '@src/lib/workspaces/navigationTransition'
import {
  isHomeTab,
  newWorkspaceTabHistory,
  type createWorkspaceTabs,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'

type Tabs = ReturnType<typeof createWorkspaceTabs>
type Destination = WorkspaceTab | 'new' | 'home'

function canAnimateTabs() {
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
  const from = items.findIndex((tab) => tab.id === active)
  const to =
    typeof destination === 'string'
      ? items.length
      : items.findIndex((tab) => tab.id === destination.id)
  if (from === to || to < 0) return navigate()
  const forward =
    destination === 'home' ? from < 0 || isHomeTab(items[from]) : to > from

  // New Tabs publish their identity as the route becomes active.
  const arrived = (id: string | undefined) =>
    typeof destination === 'string'
      ? !!id && !items.some((tab) => tab.id === id)
      : id === destination.id

  return navigateWithTransition(
    forward ? 'tab-next' : 'tab-previous',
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
  navigate: Navigate,
  href: string,
  state: { newWorkspaceTab: true | 'independent' } = newWorkspaceTabHistory
) {
  return transitionTab(tabs, 'new', () => navigate(href, { state }))
}
