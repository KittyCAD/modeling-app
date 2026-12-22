import type { ProjectRef } from '@src/lib/workspaces/scope'
import {
  selectedTab,
  isDesignDraft,
  historyForTab,
  newWorkspaceTabHistory,
  projectWorkspaceHref,
  workspaceTabHistory,
  type createWorkspaceTabs,
  type WorkspaceTab,
} from '@src/lib/workspaces/tabs'
import { recentChats } from '@src/lib/workspaces/presets'
import type { Project } from '@src/lib/projectSession/next/types'

type Tabs = ReturnType<typeof createWorkspaceTabs>
export type ChatProject = ProjectRef

export function matchesChatProject(project: Project, ref: ChatProject) {
  return ref.kind === 'cloud'
    ? project.storage?.projectId === ref.id
    : project.contents.path === ref.path
}

export function homeTabId(tabs: Tabs) {
  const homes = tabs.items
    .peek()
    .filter((tab) => tab.scope === 'global' && !isDesignDraft(tab))
  return (
    homes.find((tab) => tab.id === tabs.activeId.peek())?.id ??
    homes.find((tab) => tab.href === '/home')?.id ??
    'home:' + crypto.randomUUID()
  )
}

// Follow project-card navigation. A global tab can take on the project,
// while a bound tab keeps its editors and pending saves.
function projectTabHistory(active: WorkspaceTab | undefined) {
  return active?.scope === 'global'
    ? workspaceTabHistory(active.id)
    : newWorkspaceTabHistory
}

export function newProjectDestination(tabs: Tabs, project: ChatProject) {
  const active = selectedTab(tabs)
  const draft = active && isDesignDraft(active)
  const href = projectWorkspaceHref({ scope: 'project', project }, 'modeling')
  return {
    href,
    state: {
      ...projectTabHistory(active),
      revealArea: tabs.requestArea(href, draft ? recentChats.areaId : 'ttc', {
        workspace: 'modeling',
        policy: draft ? 'preserve' : 'reveal',
      }),
    },
  }
}

export function chatDestination(tabs: Tabs, project: ChatProject) {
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
  return {
    href: projectWorkspaceHref({ scope: 'project', project }, 'modeling'),
    state: projectTabHistory(selectedTab(tabs)),
  }
}
