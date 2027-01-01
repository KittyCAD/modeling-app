import { useSignals } from '@preact/signals-react/runtime'
import { effect, type ReadonlySignal } from '@preact/signals-core'
import { useContext, useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import {
  prepareHomeChatTransition,
  returnToHomeChat,
} from '@src/lib/zookeeper/components/useHomeChatTransition'
import { useApp } from '@src/lib/boot'
import { PATHS } from '@src/lib/navigation/paths'
import { isErr, reportRejection } from '@src/lib/trap'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  selectedTab,
  isDesignDraft,
  isHomePreview,
  workspaceTabHistory,
} from '@src/lib/workspaces/tabs'
import { focusAreaControl, placeArea } from '@src/lib/workspaces/areaFocus'
import { openAndRevealArea } from '@src/lib/workspaces/automation'
import { recentChats } from '@src/lib/workspaces/presets'
import {
  conversationKey,
  type HomePrompt,
  projectConnectionsService,
  zookeeperQuickPromptService,
} from '@src/lib/zookeeper/registry/contract'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { useChatProject } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { chatBlocker, type ChatActivity } from '@src/lib/zookeeper/chatActivity'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import {
  chatDestination,
  matchesChatProject,
  homeTabId,
  newProjectDestination,
  type ChatProject,
} from '@src/lib/zookeeper/registry/chatNavigation'
import { routerService } from '@src/lib/navigation/registry/contract'
import type { Entry, Navigate } from '@src/lib/navigation/entry'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

type ChatRequest =
  | { kind: 'picker' }
  | { kind: 'draft' }
  | { kind: 'send'; prompt: HomePrompt; newProject?: boolean }
  | { kind: 'conversation'; conversationId: string }

function explain(reason: string) {
  toast(reason, { id: 'zookeeper-new-chat' })
  return false
}

export function useRecentChatNavigation() {
  useSignals()
  const { registry, auth } = useApp()
  const chat = useChatProject()
  const preview =
    useContext(AreaPresentationContext).config?.conversation === 'home'
  const sessions = registry.optional(homeComposerPrompts)
  const tabs = registry.optional(workspaceTabsService)
  const router = registry.optional(routerService)
  const draftTab = tabs?.items.value.find(isDesignDraft)
  const inDesignDraft = !!draftTab && draftTab.id === tabs?.activeId.value
  const home = (!chat && !inDesignDraft) || preview
  const pending = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => pending.current?.(), [])
  function reveal(areaId: 'home.composer' | 'ttc') {
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    const result = openAndRevealArea(active, {
      id: areaId,
      scope: areaId === 'home.composer' ? 'global' : 'project',
      label: 'Zookeeper',
    })
    if (isErr(result)) return result
  }
  async function openProject(
    project: ChatProject,
    action: ChatRequest,
    guards?: {
      outgoing?: ReadonlySignal<ChatActivity | undefined>
      originTabId?: string
      destinationBlocker: () => string | undefined
    }
  ) {
    if (!tabs || !router || !sessions) return false
    const conversationId =
      action.kind === 'conversation' ? action.conversationId : undefined
    const prompt = action.kind === 'send' ? action.prompt : undefined
    const outgoing = guards?.outgoing
    const connections = registry.optional(projectConnectionsService)
    const origin =
      conversationId &&
      tabs.items
        .peek()
        .find(
          (tab) =>
            tab.scope !== 'global' &&
            !tab.opening.project.peek().version &&
            matchesChatProject(tab.opening.project.peek(), project) &&
            tab.id ===
              (guards?.originTabId ??
                connections?.originTabId(tab.opening, conversationId))
        )
    const inHome = origin ? isHomePreview(origin) : home
    const destination =
      action.kind === 'send' && action.newProject
        ? newProjectDestination(tabs, project)
        : chatDestination(tabs, project, inHome, {
            preservePreview: !!outgoing?.peek()?.hasPendingWork.peek(),
            originTabId: origin ? origin.id : undefined,
          })
    if (inHome)
      prepareHomeChatTransition(
        registry,
        conversationId || prompt ? 'chat' : 'welcome'
      )
    if (prompt) {
      sessions.select(project)
      const request = sessions.selection.peek()
      const source = tabs.selection.peek()?.arrangement.get()
      const handoff = registry.required(zookeeperQuickPromptService)
      const sent = await handoff.openWithDraft(destination, prompt)
      const active = selectedTab(tabs)
      if (
        sent &&
        sessions.selection.peek() === request &&
        active &&
        active.scope !== 'global' &&
        isHomePreview(active) &&
        matchesChatProject(active.opening.project.peek(), project)
      )
        tabs.focusConversation(source)
      return sent
    }
    const state =
      action.kind !== 'picker'
        ? {
            ...destination.state,
            revealArea: tabs.requestArea(destination.href, recentChats.areaId, {
              keepVisibleIn: inHome ? 'home.preview' : 'design',
              alsoReveal: 'ttc',
            }),
          }
        : { ...destination.state }
    let opened = false
    await visit(
      outgoing,
      action.kind === 'conversation' ? 'saved' : 'draft',
      (navigate) =>
        navigate(destination.href, {
          state,
          canCommit() {
            const reason = guards?.destinationBlocker()
            return reason ? explain(reason) : true
          },
          onCommit() {
            sessions.select(project, conversationId)
            opened = true
          },
        }),
      guards?.destinationBlocker
    )
    if (opened && action.kind === 'picker') {
      const error = reveal('ttc')
      if (error) return explain(error.message)
    }
    return opened
  }
  // The outgoing composer stays interactive while Home or a project loads.
  // Only saved chats can open during a reply. Switching must not cancel a
  // simulation decision or interrupt a local result write.
  async function visit(
    outgoing: ReadonlySignal<ChatActivity | undefined> | undefined,
    destination: 'saved' | 'draft' | 'home',
    run: (navigate: Navigate) => void | Promise<void>,
    destinationBlocker?: () => string | undefined
  ) {
    if (!router || !sessions || !tabs) return
    const isLatest = tabs.beginVisit()
    const existingDraft = sessions.draftRequest.peek()
    const homeRevision = sessions.homeChat.peek().revision
    let superseded = false
    let state: Entry['state']
    const stop = effect(() => {
      const draft = sessions.draftRequest.value
      const selectedHome = sessions.homeChat.value.revision !== homeRevision
      const source = outgoing?.value
      const targetReason = destinationBlocker?.()
      const blocked =
        source?.queue.value.length ||
        source?.pendingConsent?.value ||
        source?.savingResults?.value ||
        (destination !== 'saved' && source?.hasPendingWork.value)
      if (
        isLatest() &&
        !targetReason &&
        !blocked &&
        !selectedHome &&
        (!draft || draft === existingDraft)
      )
        return
      superseded = true
      if (!state) return
      router.cancelPending((entry) => {
        if (entry.state !== state) return false
        const reason = targetReason || (blocked && chatBlocker(source))
        if (reason) explain(reason)
        return true
      })
    })
    // A view transition can defer the start of navigation past a new prompt.
    const open = () =>
      run((href, options) => {
        if (superseded) return
        state = options?.state
        return router.navigate(href, options)
      })
    try {
      if (destination === 'home' && preview)
        await returnToHomeChat(registry, open)
      else await open()
    } finally {
      stop()
    }
  }
  async function openDesignDraft() {
    if (!tabs?.canNavigate.peek() || !sessions || !auth.isLoggedIn.peek())
      return false
    await visit(chat?.controller, 'draft', (navigate) =>
      tabs.openGlobal(
        { kind: 'designDraft', navigate },
        draftTab ? 'home.composer' : undefined
      )
    )
    return tabs.items
      .peek()
      .some((tab) => isDesignDraft(tab) && tab.id === tabs.activeId.peek())
  }
  async function navigate(
    project: HomeProjectEntry | undefined,
    action: ChatRequest
  ) {
    if (!tabs || !router || !sessions) return false
    const source = chat?.controller.peek()
    const path = project && conversationProjectPath(project)
    const sameChat = (controller: ChatActivity) =>
      action.kind === 'conversation' &&
      controller.projectPath === path &&
      controller.currentConversationId.value === action.conversationId
    // Reselecting a running chat must not detach its presentation. In
    // particular, detach withdraws the user's pending simulation decision.
    if (
      source &&
      sameChat(source) &&
      source.hasPendingWork.peek() &&
      !source.awaitingHistorySelection &&
      !source.isClearingChat.peek() &&
      (!source.originTabId || source.originTabId === tabs.activeId.peek())
    ) {
      tabs.beginVisit()
      router.cancelPending()
      const active = tabs.selection.peek()?.arrangement
      if (!active || active.arranging.peek()) return false
      const pane = openAndRevealArea(active, {
        id: 'ttc',
        scope: 'project',
        label: 'Zookeeper',
      })
      return isErr(pane) ? explain(pane.message) : true
    }
    const reason =
      source &&
      !sameChat(source) &&
      chatBlocker(source, action.kind === 'conversation' ? path : undefined)
    if (reason) return explain(reason)
    if (!project) {
      if (action.kind === 'draft' && (draftTab || !home))
        return openDesignDraft()
      if (
        !home ||
        preview ||
        tabs.selection.peek()?.workspace.id !== 'home.dashboard'
      ) {
        const href = PATHS.HOME + '?workspace=home.dashboard'
        let opened = false
        const state = {
          ...workspaceTabHistory(homeTabId(tabs)),
          revealArea:
            action.kind !== 'picker'
              ? tabs.requestArea(href, recentChats.areaId, {
                  keepVisibleIn: 'home.dashboard',
                })
              : undefined,
        }
        await visit(chat?.controller, 'home', (navigate) =>
          navigate(href, {
            state,
            onCommit() {
              sessions.startHomeChat()
              opened = true
            },
          })
        )
        if (!opened) return false
      } else {
        tabs.beginVisit()
        router.cancelPending()
        sessions.startHomeChat()
      }
      const error = reveal('home.composer')
      if (error) {
        reportRejection(error)
        return false
      }
      return true
    }
    const ref = project.localProjectPath
      ? { kind: 'local' as const, path: project.localProjectPath }
      : project.remoteProjectId
        ? { kind: 'cloud' as const, id: project.remoteProjectId }
        : undefined
    if (!ref) return false
    function destinationController() {
      if (!path) return
      const current = chat?.controller.value
      return (
        registry.optional(projectConnectionsService)?.forPath(path) ??
        (current?.projectPath === path ? current : undefined)
      )
    }
    function destinationBlocker() {
      const target = destinationController()
      if (target && !sameChat(target)) return chatBlocker(target)
    }
    const blocked = destinationBlocker()
    if (blocked) return explain(blocked)
    const target = destinationController()
    return openProject(ref, action, {
      destinationBlocker,
      originTabId: target && sameChat(target) ? target.originTabId : undefined,
      outgoing:
        chat?.project.peek().contents.path !== path
          ? chat?.controller
          : undefined,
    })
  }
  function open(
    project?: HomeProjectEntry,
    action: ChatRequest = { kind: 'picker' }
  ) {
    return navigate(project, action).catch((error) => {
      reportRejection(error)
      return false
    })
  }
  function startBlocker(destination: 'current' | 'new') {
    const controller = chat?.controller.peek()
    if (
      chat &&
      (!controller ||
        controller.projectPath !== chat.project.peek().contents.path)
    )
      return destination === 'current'
        ? 'This project is not available for a new chat.'
        : undefined
    return chatBlocker(controller)
  }
  function newProjectDraft() {
    pending.current?.()
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    const reason = startBlocker('new')
    if (reason) {
      explain(reason)
      return
    }
    void openDesignDraft().catch(reportRejection)
  }
  function newChat(event?: { currentTarget: HTMLButtonElement }) {
    pending.current?.()
    const active = tabs?.selection.peek()?.arrangement
    if (!active || active.arranging.peek()) return
    const source = event?.currentTarget
    const reason = startBlocker('current')
    if (reason) {
      explain(reason)
      return
    }
    const target =
      source &&
      placeArea(
        active,
        source,
        chat
          ? [{ id: 'ttc', scope: 'project', label: 'Zookeeper' }]
          : [
              { id: 'home.composer', scope: 'global', label: 'Zookeeper' },
              { id: 'ttc', scope: 'global', label: 'Zookeeper' },
            ]
      )
    if (isErr(target)) {
      reportRejection(target)
      return
    }
    if (!chat && !auth.isLoggedIn.peek()) return
    tabs?.beginVisit()
    // Starting a draft here doesn't issue a navigation to supersede an
    // earlier tab selection or a pending Back/Forward traversal.
    router?.cancelPending()
    if (chat) {
      const project = chat.project.peek()
      if (
        chat.controller.peek()?.awaitingHistorySelection ||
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
    sessions?.startDraft(chat?.project.peek().contents.path)
    if (source && target)
      pending.current = focusAreaControl(
        target,
        source,
        'textarea[data-zookeeper-composer]:not([data-follow-up])'
      )
  }
  return {
    homeConversation: preview,
    open,
    openChat: (project?: HomeProjectEntry, conversationId?: string) =>
      open(
        project,
        conversationId
          ? { kind: 'conversation', conversationId }
          : { kind: 'draft' }
      ),
    focusConversation: () => tabs?.focusConversation(),
    newChat,
    newProjectDraft,
    hasDesignDraft: !!draftTab,
    inDesignDraft,
    openNewProject: (project: ChatProject, prompt: HomePrompt) =>
      openProject(project, { kind: 'send', prompt, newProject: true }),
    activeKey: sessions?.activeKey.value,
  }
}
