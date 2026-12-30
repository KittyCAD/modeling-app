import type { ProjectRef } from '@src/lib/workspaces/scope'
import {
  selectedTab,
  isDesignDraft,
  isHomePreview,
  historyForTab,
  newWorkspaceTabHistory,
  projectWorkspaceHref,
  workspaceTabHistory,
  workspaceIdForTab,
  type WorkspaceTab,
  type createWorkspaceTabs,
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
    .filter(
      (tab) =>
        (tab.scope === 'global' && !isDesignDraft(tab)) || isHomePreview(tab)
    )
  return (
    homes.find((tab) => tab.id === tabs.activeId.peek())?.id ??
    homes.find((tab) => isHomePreview(tab) || tab.href === '/home')?.id ??
    'home:' + crypto.randomUUID()
  )
}

export function newProjectDestination(tabs: Tabs, project: ChatProject) {
  const active = selectedTab(tabs)
  if (active && isDesignDraft(active)) {
    const href = projectWorkspaceHref({ scope: 'project', project }, 'modeling')
    return {
      href,
      state: {
        ...workspaceTabHistory(active.id),
        revealArea: tabs.requestArea(href, recentChats.areaId, {
          keepVisibleIn: 'modeling',
        }),
      },
    }
  }
  const destination = chatDestination(tabs, project, true)
  return {
    ...destination,
    state: { ...destination.state, newHomeProject: true },
  }
}

// Design uses the code workspace for files without a modeling view.
function isDesignFile(tab: WorkspaceTab) {
  const id = workspaceIdForTab(tab)
  return id === 'modeling' || id === 'code'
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
          isDesignFile(tab)
      )
    const target =
      design.find((tab) => tab.id === tabs.activeId.peek()) ??
      design.sort((a, b) => tabs.lastVisit(b.id) - tabs.lastVisit(a.id))[0]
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
