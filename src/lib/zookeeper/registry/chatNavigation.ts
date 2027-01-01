import type { ProjectRef } from '@src/lib/workspaces/scope'
import {
  selectedTab,
  findOpenProjectTab,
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

export function homeTabId(tabs: Tabs, preservePreview = false) {
  // The opening owns the selected conversation and the file to resume on Back.
  if (preservePreview) return 'home:' + crypto.randomUUID()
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

export function chatDestination(
  tabs: Tabs,
  project: ChatProject,
  home: boolean,
  options?: { preservePreview: boolean; originTabId?: string }
) {
  const href = projectWorkspaceHref(
    { scope: 'project', project },
    home ? 'home.preview' : 'design'
  )
  const candidates = tabs.items.peek().filter((tab) => {
    if (
      tab.scope === 'global' ||
      tab.opening.project.peek().version ||
      !matchesChatProject(tab.opening.project.peek(), project)
    )
      return false
    return home === isHomePreview(tab)
  })
  const matching = candidates.filter((tab) => {
    if (home) return true
    const workspace = workspaceIdForTab(tab)
    return (
      workspace === 'modeling' ||
      workspace === 'project' ||
      workspace === 'code'
    )
  })
  // Workspace commands for a running reply belong to the tab that sent it.
  const target =
    candidates.find((tab) => tab.id === options?.originTabId) ??
    matching.find((tab) => tab.id === tabs.activeId.peek()) ??
    matching
      .filter((tab) => workspaceIdForTab(tab) === 'modeling')
      .sort((a, b) => tabs.lastVisit(b.id) - tabs.lastVisit(a.id))[0] ??
    matching[0]
  if (target && target.scope !== 'global') {
    // Keep the selected file. A project-only view still needs to discover
    // an entrypoint to send a follow-up.
    if (!target.file) return { href, state: workspaceTabHistory(target.id) }
    // Let Design choose Code or Modeling for the current file, even if a
    // replacement file would normally open in a custom workspace.
    if (!home)
      return {
        href: projectWorkspaceHref(
          { scope: 'project', project, file: target.file },
          'design'
        ),
        state: { ...workspaceTabHistory(target.id), resumeTabFile: true },
      }
    return { href: target.href, state: historyForTab(target) }
  }
  // Design changes the workspace of an existing project tab even when its
  // current workspace cannot show chats. Closing that tab must cancel the load.
  if (!home) {
    const reusable = findOpenProjectTab(
      tabs.items.peek(),
      project.kind === 'local'
        ? { localProjectPath: project.path }
        : { remoteProjectId: project.id }
    )
    return {
      href,
      state: reusable
        ? workspaceTabHistory(reusable.id)
        : newWorkspaceTabHistory,
    }
  }
  return {
    href,
    state: workspaceTabHistory(homeTabId(tabs, options?.preservePreview)),
  }
}
