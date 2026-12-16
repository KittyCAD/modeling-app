import type { ProjectRef } from '@src/lib/workspaces/scope'
import {
  isHomePreview,
  historyForTab,
  newWorkspaceTabHistory,
  projectWorkspaceHref,
  workspaceTabHistory,
  type createWorkspaceTabs,
} from '@src/lib/workspaces/tabs'
import type { Project } from '@src/lib/projectSession/next/types'

type Tabs = ReturnType<typeof createWorkspaceTabs>
export type ChatProject = typeof ProjectRef.Type

export function matchesChatProject(project: Project, ref: ChatProject) {
  return ref.kind === 'cloud'
    ? project.storage?.projectId === ref.id
    : project.contents.path === ref.path
}

export function homeTabId(tabs: Tabs) {
  const homes = tabs.items
    .peek()
    .filter((tab) => tab.scope === 'global' || isHomePreview(tab))
  return (
    homes.find((tab) => tab.id === tabs.activeId.peek())?.id ??
    homes.find((tab) => isHomePreview(tab) || tab.href === '/home')?.id ??
    'home:' + crypto.randomUUID()
  )
}

export function chatDestination(
  tabs: Tabs,
  project: ChatProject,
  home: boolean
) {
  if (!home) {
    const design = tabs.items
      .peek()
      .filter(
        (tab) =>
          tab.scope !== 'global' &&
          matchesChatProject(tab.opening.project.peek(), project) &&
          new URLSearchParams(tab.href.split('?')[1]).get('workspace') ===
            'modeling'
      )
    const target =
      design.find((tab) => tab.id === tabs.activeId.peek()) ?? design[0]
    if (target) return { href: target.href, state: historyForTab(target) }
  }
  return {
    href: projectWorkspaceHref(
      { scope: 'project', project },
      home ? 'home.preview' : 'modeling'
    ),
    state: home ? workspaceTabHistory(homeTabId(tabs)) : newWorkspaceTabHistory,
  }
}
