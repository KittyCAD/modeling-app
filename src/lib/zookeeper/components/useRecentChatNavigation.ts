import { useSignals } from '@preact/signals-react/runtime'
import { type MouseEvent, useContext, useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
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
  const pending = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => pending.current?.(), [])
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
  function newChat(event?: MouseEvent<HTMLButtonElement>) {
    pending.current?.()
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    const source = event?.currentTarget
    const surface = source?.closest('[data-layout-surface]')
    const current = source?.closest<HTMLElement>('[data-area-id]')
    // Without a bound project, both Area types host the Home composer.
    const composers = leaves(active.get()).filter(
      (item) =>
        item.areaId === 'ttc' || (!chat && item.areaId === 'home.composer')
    )
    let id = composers.find((item) => item.id === current?.dataset.areaId)?.id
    if (surface && !id) {
      const existing = composers.find((item) => !item.collapsed) ?? composers[0]
      const type = existing?.areaId ?? (chat ? 'ttc' : 'home.composer')
      const target = openAndRevealArea(active, {
        id: type,
        scope: type === 'ttc' ? 'project' : 'global',
        label: 'Zookeeper',
      })
      if (isErr(target)) {
        reportRejection(target)
        return
      }
      id = target
    }
    if (chat) {
      const project = chat.opening.project.peek()
      const controller = chat.controller.peek()
      if (!controller || controller.projectPath !== project.contents.path)
        return
      const queued = controller.queue.peek().length > 0
      if (queued || controller.hasPendingWork.peek()) {
        toast(
          queued
            ? 'Finish or remove queued messages before starting a new chat.'
            : 'Wait for Zookeeper to finish or stop the current response first.',
          { id: 'zookeeper-new-chat' }
        )
        return
      }
      if (
        sessions?.activeKey.peek() !== conversationKey(project.contents.path)
      ) {
        if (preview) prepareHomeChatTransition(registry, 'welcome')
        sessions?.select(
          project.storage
            ? { kind: 'cloud', id: project.storage.projectId }
            : { kind: 'local', path: project.contents.path }
        )
      }
    }
    if (source && surface && id) focusFirstPrompt(surface, id, source)
  }
  function focusFirstPrompt(
    surface: Element,
    id: string,
    source: HTMLButtonElement
  ) {
    // Wait for the first-prompt field when the previous conversation unmounts.
    const selector = `[data-area-id="${CSS.escape(id)}"] textarea[data-zookeeper-composer]:not([data-follow-up])`
    const focus = () => {
      const field = surface.querySelector<HTMLTextAreaElement>(selector)
      if (!field || field.matches(':disabled')) return false
      field.focus()
      return document.activeElement === field
    }
    if (focus()) return
    // The composer may still be loading in the newly mounted Area.
    const observer = new MutationObserver(() => {
      if (focus()) stop()
    })
    // Workspace can refocus the trigger and the Area as it expands.
    // Stop waiting if the user moves on to Search or another control.
    const onFocus = ({ target }: FocusEvent) => {
      if (target === source) return
      if (target instanceof HTMLElement && target.dataset.areaId === id) return
      stop()
    }
    const stop = () => {
      observer.disconnect()
      document.removeEventListener('focusin', onFocus)
      clearTimeout(timer)
      pending.current = undefined
    }
    const timer = setTimeout(stop, 5000)
    pending.current = stop
    document.addEventListener('focusin', onFocus)
    observer.observe(surface, {
      childList: true,
      subtree: true,
      attributeFilter: ['disabled', 'data-follow-up'],
    })
  }
  return {
    open,
    focusConversation,
    newChat,
    openNewProject: (project: ChatProject, prompt: HomePrompt) =>
      openProject(project, { prompt }),
    activeKey: sessions?.activeKey.value,
  }
}
