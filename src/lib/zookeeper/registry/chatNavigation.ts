import type { ProjectRef } from '@src/lib/workspaces/scope'
import {
  selectedTab,
  isDesignDraft,
  isHomePreview,
  historyForTab,
  workspaceIdForTab,
  newWorkspaceTabHistory,
  projectWorkspaceHref,
  workspaceTabHistory,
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

export function homeTabId(
  tabs: Tabs,
  project?: ChatProject,
  preservePreview = false
) {
  const homes = tabs.items
    .peek()
    .filter(
      (tab) =>
        (tab.scope === 'global' && !isDesignDraft(tab)) || isHomePreview(tab)
    )
  const matching = homes.find(
    (tab) =>
      project &&
      tab.scope !== 'global' &&
      matchesChatProject(tab.opening.project.peek(), project)
  )
  if (matching) return matching.id
  // The opening owns the selected conversation and the file to resume on Back.
  if (preservePreview) return 'home:' + crypto.randomUUID()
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

export function chatDestination(
  tabs: Tabs,
  project: ChatProject,
  home: boolean,
  options?: { preservePreview: boolean }
) {
  const href = projectWorkspaceHref(
    { scope: 'project', project },
    home ? 'home.preview' : 'modeling'
  )
  if (!home) {
    const design = tabs.items.peek().filter((tab) => {
      const workspace = workspaceIdForTab(tab)
      return (
        tab.scope !== 'global' &&
        matchesChatProject(tab.opening.project.peek(), project) &&
        (workspace === 'modeling' ||
          workspace === 'project' ||
          workspace === 'code')
      )
    })
    const target =
      design.find((tab) => tab.id === tabs.activeId.peek()) ?? design[0]
    if (target && target.scope !== 'global') {
      // Reuse the tab, but let a project-only view discover the file needed
      // to send a follow-up.
      if (!target.file) return { href, state: workspaceTabHistory(target.id) }
      return { href: target.href, state: historyForTab(target) }
    }
  }
  return {
    href,
    state: home
      ? workspaceTabHistory(homeTabId(tabs, project, options?.preservePreview))
      : newWorkspaceTabHistory,
  }
}
