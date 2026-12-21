import { useSignals } from '@preact/signals-react/runtime'
import { useContext } from 'react'
import {
  prepareHomeChatTransition,
  returnToHomeChat,
} from '@src/lib/zookeeper/components/useHomeChatTransition'
import { useApp } from '@src/lib/boot'
import { PATHS } from '@src/lib/routePaths'
import { isErr, reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { isHomePreview, workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import { collapseOthers, leaves, revealArea } from '@src/lib/workspaces/layout'
import {
  conversationKey,
  type HomePrompt,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/registry/contract'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { HomePreviewContext } from '@src/lib/projectSession/next/HomePreviewContext'
import {
  chatDestination,
  matchesChatProject,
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
  function focusConversation() {
    const arrangement = tabs?.selection.peek()?.arrangement
    if (!arrangement) return
    // Keep the conversation and its preview side by side, wherever they moved.
    collapseOthers(
      arrangement,
      (item) => item.areaId === 'ttc' || item.areaId === 'kcl.modeling'
    )
  }
  function reveal(areaId: string) {
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    if (areaId === 'home.composer') {
      const result = openAndRevealArea(active, {
        id: areaId,
        scope: 'global',
        label: 'Zookeeper',
      })
      if (isErr(result)) return result
      return
    }
    const root = active.get()
    const visible = revealArea(root, areaId)
    if (visible !== root) active.set(visible)
  }
  async function openProject(
    project: ChatProject,
    { conversationId, prompt }: { conversationId?: string; prompt?: HomePrompt }
  ) {
    if (!tabs || !router || !sessions) return false
    const destination = chatDestination(tabs, project, home)
    if (home)
      prepareHomeChatTransition(
        registry,
        conversationId || prompt ? 'chat' : 'welcome'
      )
    sessions.select(project, conversationId)
    const request = sessions.selection.peek()
    if (prompt) {
      const handoff = registry.required(zookeeperQuickPromptService)
      const sent = await handoff.openOnHome(destination, prompt)
      const active = tabs.items
        .peek()
        .find((tab) => tab.id === tabs.activeId.peek())
      if (
        sent &&
        sessions.selection.peek() === request &&
        active &&
        active.scope !== 'global' &&
        isHomePreview(active) &&
        matchesChatProject(active.opening.project.peek(), project)
      )
        focusConversation()
      return sent
    }
    await router.navigate(destination.href, { state: destination.state })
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
        tabs.selection.peek()?.workspace.id !== 'home.dashboard'
      ) {
        const openHome = () =>
          router.navigate(PATHS.HOME, {
            state: workspaceTabHistory(homeTabId(tabs)),
          })
        if (preview) await returnToHomeChat(registry, openHome)
        else await openHome()
      }
      const error = reveal('home.composer')
      if (error) {
        reportRejection(error)
        return false
      }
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
  function startProjectChat() {
    if (!chat) return
    const project = chat.opening.project.peek()
    sessions?.select(
      project.storage
        ? { kind: 'cloud', id: project.storage.projectId }
        : { kind: 'local', path: project.contents.path }
    )
  }
  function newChat() {
    if (!chat || preview) {
      void open()
      return
    }
    startProjectChat()
    reveal('ttc')
  }
  function workspacePrompt() {
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    const composers = leaves(active.get()).filter(
      (item) => item.areaId === 'home.composer' || item.areaId === 'ttc'
    )
    const existing = composers.find((item) => !item.collapsed) ?? composers[0]
    const id = existing?.areaId ?? (chat ? 'ttc' : 'home.composer')
    const target = openAndRevealArea(active, {
      id,
      scope: id === 'ttc' ? 'project' : 'global',
      label: 'Zookeeper',
    })
    if (isErr(target)) {
      reportRejection(target)
      return
    }
    if (id === 'ttc' && chat) {
      const draft = conversationKey(chat.opening.project.peek().contents.path)
      if (sessions?.activeKey.peek() !== draft) startProjectChat()
    }
    return target
  }
  return {
    open,
    workspacePrompt,
    focusConversation,
    newChat,
    openNewProject: (project: ChatProject, prompt: HomePrompt) =>
      openProject(project, { prompt }),
    activeKey: sessions?.activeKey.value,
  }
}
