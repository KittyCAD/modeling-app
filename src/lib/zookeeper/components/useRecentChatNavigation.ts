import { useSignals } from '@preact/signals-react/runtime'
import { useContext } from 'react'
import {
  prepareHomeChatTransition,
  returnToHomeChat,
} from '@src/lib/zookeeper/components/useHomeChatTransition'
import { useApp } from '@src/lib/boot'
import { PATHS } from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { revealArea } from '@src/lib/workspaces/layout'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { HomePreviewContext } from '@src/lib/projectSession/next/HomePreviewContext'
import {
  chatDestination,
  homeTabId,
  type ChatProject,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { routerService } from '@src/registry/contracts/router'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

export function useRecentChatNavigation() {
  useSignals()
  const { registry } = useApp()
  const chat = useContext(ProjectZookeeperContext)
  const preview = useContext(HomePreviewContext)
  const home = !chat || preview
  const sessions = registry.optional(homeComposerPrompts)
  const tabs = registry.optional(workspaceTabsService)
  const router = registry.optional(routerService)
  function reveal(areaId: string) {
    const active = tabs?.library.active.peek()
    if (!active || active.arranging.peek()) return
    const root = active.get()
    const visible = revealArea(root, areaId)
    if (visible !== root) active.set(visible)
  }
  async function openProject(
    project: ChatProject,
    {
      conversationId,
      newProject,
    }: { conversationId?: string; newProject?: boolean }
  ) {
    if (!tabs || !router || !sessions) return false
    const { href, state } = chatDestination(tabs, project, home)
    if (home)
      prepareHomeChatTransition(
        registry,
        conversationId || newProject ? 'chat' : 'welcome'
      )
    sessions.select(project, conversationId)
    const request = sessions.selection.peek()
    await router.navigate(href, {
      state: newProject ? { ...state, newHomeProject: true } : state,
    })
    if (sessions.selection.peek() !== request) return false
    reveal('ttc')
    return true
  }
  async function navigate(project?: HomeProjectEntry, conversationId?: string) {
    if (!tabs || !router || !sessions) return false
    if (!project) {
      if (
        !home ||
        preview ||
        tabs.library.active.peek()?.definition.id !== 'home.dashboard'
      ) {
        const openHome = () =>
          router.navigate(PATHS.HOME, {
            state: workspaceTabHistory(homeTabId(tabs)),
          })
        if (preview) await returnToHomeChat(registry, openHome)
        else await openHome()
      }
      reveal('home.composer')
      sessions.startHomeChat()
      return true
    }
    const ref = project.localProjectPath
      ? { kind: 'local' as const, path: project.localProjectPath }
      : project.remoteProjectId
        ? { kind: 'cloud' as const, id: project.remoteProjectId }
        : undefined
    if (!ref) return false
    return openProject(ref, { conversationId })
  }
  function open(project?: HomeProjectEntry, conversationId?: string) {
    return navigate(project, conversationId).catch((error) => {
      reportRejection(error)
      return false
    })
  }
  function newChat() {
    if (!chat || preview) {
      void open()
      return
    }
    const project = chat.opening.project.peek()
    sessions?.select(
      project.storage
        ? { kind: 'cloud', id: project.storage.projectId }
        : { kind: 'local', path: project.contents.path }
    )
    reveal('ttc')
  }
  return {
    open,
    newChat,
    openNewProject: (project: ChatProject) =>
      openProject(project, { newProject: true }),
    activeKey: sessions?.activeKey.value,
  }
}
