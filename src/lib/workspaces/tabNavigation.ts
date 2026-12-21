import type { NavigateFunction } from 'react-router-dom'
import { PATHS } from '@src/lib/routePaths'
import {
  newWorkspaceTabHistory,
  workspaceTabHistory,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'

type Tabs = ReturnType<typeof createWorkspaceTabs>

export function openNewTab(navigate: NavigateFunction, href: string) {
  return navigate(href, { state: newWorkspaceTabHistory })
}

export async function openHomeTab(
  tabs: Tabs | undefined,
  navigate: NavigateFunction,
  workspace: string,
  areaId?: string,
  params?: Record<string, string>
) {
  const search = new URLSearchParams({ workspace, ...params })
  const href = `${PATHS.HOME}?${search}`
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
  const state = workspaceTabHistory(
    existing?.id ?? 'home:' + crypto.randomUUID()
  )
  await navigate(href, {
    state:
      areaId && tabs
        ? { ...state, revealArea: tabs.requestArea(href, areaId) }
        : state,
  })
}
