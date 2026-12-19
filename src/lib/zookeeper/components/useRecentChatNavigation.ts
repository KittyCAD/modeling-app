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
import { workspaceTabHistory } from '@src/lib/workspaces/tabs'
import { openLayout } from '@src/lib/workspaces/automation'
import { currentTabArea, showTabArea } from '@src/lib/workspaces/tabArea'
import { area, homeTools } from '@src/lib/workspaces/presets'
import { leaves, revealArea } from '@src/lib/workspaces/layout'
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
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    const root = active.get()
    const visible =
      areaId === 'home.composer'
        ? openLayout(root, { id: areaId, scope: 'global', label: 'Zookeeper' })
        : revealArea(root, areaId)
    if (isErr(visible)) return visible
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
      return handoff.openOnHome(destination, prompt)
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
  async function openFocusedHomeChat() {
    if (!(await open())) return
    const active = tabs?.selection.peek()?.arrangement
    if (
      active?.definition.id === 'home.dashboard' &&
      !active.arranging.peek()
    ) {
      // A fresh selection folds tools reopened since the last New Chat.
      active.collapseTemporarily((root) => homeTools(root))
    }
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
    const temporary = currentTabArea(active)
    const existing =
      composers.find((item) => !item.collapsed) ??
      (temporary?.areaId === 'home.composer' || temporary?.areaId === 'ttc'
        ? temporary
        : composers[0])
    const target =
      existing ??
      (chat
        ? area(crypto.randomUUID(), 'project', 'ttc')
        : area(crypto.randomUUID(), 'global', 'home.composer'))
    if (target.areaId === 'ttc' && chat) {
      const draft = conversationKey(chat.opening.project.peek().contents.path)
      if (sessions?.activeKey.peek() !== draft) startProjectChat()
    }
    if (!existing || existing.collapsed) showTabArea(active, target)
    return target.id
  }
  return {
    open,
    workspacePrompt,
    openFocusedHomeChat,
    newChat,
    openNewProject: (project: ChatProject, prompt: HomePrompt) =>
      openProject(project, { prompt }),
    activeKey: sessions?.activeKey.value,
  }
}
