import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import {
  prepareHomeChatTransition,
  returnToHomeChat,
} from '@src/lib/zookeeper/components/useHomeChatTransition'
import { useApp } from '@src/lib/boot'
import { PATHS } from '@src/lib/routePaths'
import { isErr, reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  isDesignDraft,
  isHomePreview,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { transitionTab } from '@src/lib/workspaces/tabTransition'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import { collapseOthers, leaves, revealArea } from '@src/lib/workspaces/layout'
import { recentChats } from '@src/lib/workspaces/presets'
import {
  conversationKey,
  type HomePrompt,
  projectConnectionsService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/registry/contract'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { HomePreviewContext } from '@src/lib/projectSession/next/HomePreviewContext'
import {
  chatDestination,
  matchesChatProject,
  homeTabId,
  newProjectDestination,
  type ChatProject,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { routerService } from '@src/registry/contracts/router'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

type ChatLink = { conversationId?: string }

export function useRecentChatNavigation() {
  useSignals()
  const { registry, auth } = useApp()
  const chat = useContext(ProjectZookeeperContext)
  const preview = useContext(HomePreviewContext)
  const sessions = registry.optional(homeComposerPrompts)
  const tabs = registry.optional(workspaceTabsService)
  const router = registry.optional(routerService)
  const draftTab = tabs?.items.value.find(isDesignDraft)
  const inDesignDraft = !!draftTab && draftTab.id === tabs?.activeId.value
  const home = (!chat && !inDesignDraft) || preview
  const pending = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => pending.current?.(), [])
  function focusConversation(keepChatsOpen = false) {
    const arrangement = tabs?.selection.peek()?.arrangement
    if (!arrangement) return
    // Keep the conversation and its preview side by side, wherever they moved.
    collapseOthers(
      arrangement,
      (item) =>
        item.areaId === 'ttc' ||
        item.areaId === 'kcl.modeling' ||
        item.areaId === recentChats.areaId,
      keepChatsOpen ? recentChats.areaId : undefined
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
    { link, prompt }: { link?: ChatLink; prompt?: HomePrompt }
  ) {
    if (!tabs || !router || !sessions) return false
    const conversationId = link?.conversationId
    const destination = prompt
      ? newProjectDestination(tabs, project)
      : chatDestination(tabs, project, home)
    if (home)
      prepareHomeChatTransition(
        registry,
        conversationId || prompt ? 'chat' : 'welcome'
      )
    sessions.select(project, conversationId)
    const request = sessions.selection.peek()
    if (prompt) {
      const source = tabs.selection.peek()?.arrangement
      const keepChatsOpen =
        source &&
        leaves(source.get()).some(
          (item) => item.areaId === recentChats.areaId && !item.collapsed
        )
      const handoff = registry.required(zookeeperQuickPromptService)
      const sent = await handoff.openWithDraft(destination, prompt)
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
        focusConversation(keepChatsOpen)
      return sent
    }
    const state = link
      ? {
          ...destination.state,
          revealArea: tabs.requestArea(destination.href, recentChats.areaId, {
            keepVisibleIn: home ? 'home.preview' : 'modeling',
          }),
        }
      : destination.state
    await router.navigate(destination.href, { state })
    if (sessions.selection.peek() !== request) return false
    reveal('ttc')
    return true
  }
  async function openDesignDraft() {
    if (!tabs || !router || !sessions || !auth.isLoggedIn.peek()) return false
    const existing = tabs.items.peek().find(isDesignDraft)
    const id = existing?.id ?? 'home:' + crypto.randomUUID()
    const href = existing?.href ?? PATHS.HOME + '?workspace=design'
    await transitionTab(tabs, existing ?? 'new', () =>
      router.navigate(href, {
        state: {
          ...workspaceTabHistory(id),
          designDraft: true,
          revealArea: existing && tabs.requestArea(href, 'home.composer'),
        },
      })
    )
    return tabs.activeId.peek() === id
  }
  async function navigate(project?: HomeProjectEntry, link?: ChatLink) {
    if (!tabs || !router || !sessions) return false
    if (!project) {
      if (link && (draftTab || !home)) return openDesignDraft()
      if (
        !home ||
        preview ||
        tabs.selection.peek()?.workspace.id !== 'home.dashboard'
      ) {
        const openHome = () =>
          router.navigate(PATHS.HOME, {
            state: {
              ...workspaceTabHistory(homeTabId(tabs)),
              revealArea:
                link &&
                tabs.requestArea(PATHS.HOME, recentChats.areaId, {
                  keepVisibleIn: 'home.dashboard',
                }),
            },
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
    const path = conversationProjectPath(project)
    const target =
      path && registry.optional(projectConnectionsService)?.forPath(path)
    if (
      target &&
      (!link?.conversationId ||
        link.conversationId !== target.currentConversationId.peek()) &&
      !canLeaveConversation(target)
    )
      return false
    return openProject(ref, { link })
  }
  function open(project?: HomeProjectEntry, link?: ChatLink) {
    return navigate(project, link).catch((error) => {
      reportRejection(error)
      return false
    })
  }
  function canStartChat(destination: 'current' | 'new') {
    if (!chat) return auth.isLoggedIn.peek()
    const controller = chat.controller.peek()
    const project = chat.opening.project.peek()
    // A read-only project has no controller, but can still launch a new design.
    if (!controller || controller.projectPath !== project.contents.path)
      return destination === 'new' && auth.isLoggedIn.peek()
    return canLeaveConversation(controller)
  }
  function canLeaveConversation(controller: ZookeeperSessionController) {
    const queued = controller.queue.peek().length > 0
    if (!queued && !controller.hasPendingWork.peek()) return true
    toast(
      queued
        ? 'Finish or remove queued messages before starting a new chat.'
        : 'Wait for Zookeeper to finish or stop the current response first.',
      { id: 'zookeeper-new-chat' }
    )
    return false
  }
  function newProjectDraft() {
    pending.current?.()
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek() || !canStartChat('new')) return
    void openDesignDraft().catch(reportRejection)
  }
  function newChat(event?: { currentTarget: HTMLButtonElement }) {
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
    // Home shows the sign-in prompt in place of an editable draft.
    if (!canStartChat('current')) return
    if (chat) {
      const project = chat.opening.project.peek()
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
    sessions?.startDraft(chat?.opening.project.peek().contents.path)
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
    openChat: (project?: HomeProjectEntry, conversationId?: string) =>
      open(project, { conversationId }),
    focusConversation,
    newChat,
    newProjectDraft,
    hasDesignDraft: !!draftTab,
    inDesignDraft,
    openNewProject: (project: ChatProject, prompt: HomePrompt) =>
      openProject(project, { prompt }),
    activeKey: sessions?.activeKey.value,
  }
}
