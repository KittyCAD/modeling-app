import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { computed, effect, signal } from '@preact/signals-core'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { zookeeperArea } from '@src/lib/zookeeper/registry/area'
import {
  type DraftRequest,
  firstPromptKey,
} from '@src/lib/zookeeper/composerDrafts'
import type { ChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { factory, provide, service } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  leaves,
  revealArea,
  type Arrangement,
} from '@src/lib/workspaces/layout'
import { commandLauncherService } from '@src/lib/commands/launcher'

function isColdLaunch() {
  if (typeof window === 'undefined' || window.electron?.isFirstWindow === false)
    return false
  // The renderer is recreated on reload, but the window session survives.
  try {
    const key = 'zds.zookeeper.launched'
    if (window.sessionStorage.getItem(key)) return false
    window.sessionStorage.setItem(key, '1')
    return true
  } catch {
    return false
  }
}

export const composerLauncherService = service<{
  takeIntro(): boolean
  attach(open: () => boolean): () => void
}>('zookeeper.composer-launcher')

export const composerLauncher = factory({
  dependencies: { tabs: observeService(workspaceTabsService) },
  create: ({ tabs }) => {
    let introAvailable = false
    const targets = new Set<() => boolean>()
    const active = () => tabs.current.peek()?.selection.peek()?.arrangement
    let pending: Arrangement | undefined
    let frame: number | undefined
    function focus() {
      return [...targets].reverse().some((open) => open())
    }
    function focusRevealed() {
      if (!pending) return
      if (pending !== active() || focus()) pending = undefined
    }
    return {
      items: [
        provide(composerLauncherService, {
          takeIntro() {
            const available = introAvailable
            introAvailable = false
            return available
          },
          attach(open) {
            targets.add(open)
            focusRevealed()
            return () => {
              targets.delete(open)
            }
          },
        }),
        provide(commandLauncherService, {
          open() {
            const arrangement = active()
            if (arrangement && !arrangement.arranging.peek()) {
              const root = arrangement.get()
              const visible = revealArea(root, 'home.composer')
              if (visible !== root) {
                pending = arrangement
                arrangement.set(visible)
                if (frame !== undefined) cancelAnimationFrame(frame)
                frame = requestAnimationFrame(focusRevealed)
                return true
              }
            }
            pending = undefined
            return focus()
          },
        }),
      ],
      start() {
        introAvailable = isColdLaunch()
        if (!introAvailable) return
        // Only a composer visible in the initial workspace can play the intro.
        return effect(() => {
          if (!introAvailable) return
          const initial = tabs.current.value?.selection.value?.arrangement
          if (!initial) return
          introAvailable = leaves(initial.get()).some(
            (area) => area.areaId === 'home.composer' && !area.collapsed
          )
        })
      },
      dispose() {
        if (frame !== undefined) cancelAnimationFrame(frame)
        targets.clear()
      },
    }
  },
})

export type ChatSelection = {
  project: ChatProject
  conversationId: string | null
}

const connectionTimeoutMs = 15_000

export function createComposerSessions(isPaneOpen = () => true) {
  const activity = createApplicationActivity()
  let homeCount = 0
  const projectKey = signal<{ key: string }>()
  const homeKey = signal<string>()
  const dialogOpen = signal(false)
  let creatingProject: number | undefined
  const homeChat = signal({ revision: 0, focus: false })
  // A deliberate New chat has a destination even before there is a draft to save.
  const draftRequest = signal<DraftRequest>()
  const selection = signal<ChatSelection>()
  const failed = signal<ChatSelection>()
  let connectionTimeout: ReturnType<typeof setTimeout> | undefined
  const reasoning = signal<string>()

  function stopWaiting(failure?: ChatSelection) {
    clearTimeout(connectionTimeout)
    connectionTimeout = undefined
    failed.value = failure
  }
  function fail(request: ChatSelection | undefined) {
    if (request && selection.peek() === request) stopWaiting(request)
  }
  function waitForConnection(request: ChatSelection) {
    if (connectionTimeout !== undefined || selection.peek() !== request) return
    connectionTimeout = setTimeout(() => fail(request), connectionTimeoutMs)
  }

  let lastSelection: ChatSelection | undefined
  return {
    activity,
    projectKey: computed(() => projectKey.value?.key),
    activeKey: computed(() =>
      dialogOpen.value || isPaneOpen()
        ? (projectKey.value?.key ?? homeKey.value)
        : homeKey.value
    ),
    attachDialog() {
      dialogOpen.value = true
      return () => {
        dialogOpen.value = false
      }
    },
    homeChat,
    isCreatingProject(revision: number) {
      return creatingProject === revision
    },
    beginProjectCreation(revision: number) {
      if (creatingProject === revision || homeChat.peek().revision !== revision)
        return
      creatingProject = revision
      return () => {
        if (creatingProject === revision) creatingProject = undefined
      }
    },
    draftRequest,
    startDraft(projectPath?: string) {
      draftRequest.value = { key: firstPromptKey(projectPath), projectPath }
    },
    attachHome(key: string, onLeave: () => void) {
      homeCount++
      homeKey.value = key
      return () => {
        if (--homeCount) return
        if (draftRequest.peek()?.key === key) draftRequest.value = undefined
        homeKey.value = undefined
        onLeave()
      }
    },
    startHomeChat() {
      draftRequest.value = undefined
      selection.value = undefined
      stopWaiting()
      homeChat.value = { revision: homeChat.peek().revision + 1, focus: true }
    },
    clearHomeFocus() {
      homeChat.value = { ...homeChat.peek(), focus: false }
    },
    selection,
    failed,
    fail,
    waitForConnection,
    connected(request: ChatSelection | undefined) {
      if (request && selection.peek() === request) stopWaiting()
    },
    retry(request: ChatSelection | undefined) {
      if (!request || request !== failed.peek() || request !== selection.peek())
        return
      const next = { ...request }
      selection.value = next
      stopWaiting()
      waitForConnection(next)
    },
    reasoning,
    setReasoning(mode?: string) {
      reasoning.value = mode
    },
    setActiveKey(key?: string) {
      const draft = draftRequest.peek()
      if (draft && draft.key === projectKey.peek()?.key && draft.key !== key)
        draftRequest.value = undefined
      // A replacement pane can already be showing the very same chat.
      const owner = key === undefined ? undefined : { key }
      projectKey.value = owner
      return () => {
        if (projectKey.peek() === owner) projectKey.value = undefined
      }
    },
    select(project: ChatProject, conversationId?: string) {
      draftRequest.value = undefined
      selection.value = { project, conversationId: conversationId ?? null }
      stopWaiting()
    },
    takeSelection(request: ChatSelection | undefined) {
      if (!request || request === lastSelection) return
      lastSelection = request
      return request.conversationId
    },
    cancel(request: ChatSelection | undefined) {
      if (request && selection.peek() === request) {
        selection.value = undefined
        stopWaiting()
      }
    },
    reset(this: void) {
      lastSelection = undefined
      draftRequest.value = undefined
      projectKey.value = undefined
      selection.value = undefined
      stopWaiting()
      reasoning.value = undefined
      activity.clear()
      homeChat.value = { revision: homeChat.peek().revision + 1, focus: false }
    },
  }
}

export const homeComposerPrompts = service<
  ReturnType<typeof createComposerSessions>
>('zookeeper.home-composer-prompts')
export const homeComposerHandoff = factory({
  dependencies: {
    visibility: observeService(workspaceVisibilityService),
    tabs: observeService(workspaceTabsService),
  },
  create: ({ visibility, tabs }) => {
    const chats = createComposerSessions(
      () => visibility.current.value?.isOpen(zookeeperArea.id) ?? false
    )
    return {
      items: [provide(homeComposerPrompts, chats)],
      start: () =>
        effect(() =>
          tabs.current.value?.activeId.subscribe(() => {
            chats.draftRequest.value = undefined
          })
        ),
      dispose: chats.reset,
    }
  },
})
