import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { signal } from '@preact/signals-core'
import type { ChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { factory, provide, service } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { revealArea, type Arrangement } from '@src/lib/workspaces/layout'
import { commandLauncherService } from '@src/lib/commands/launcher'

export const composerLauncherService = service<{
  attach(open: () => boolean): () => void
}>('zookeeper.composer-launcher')

export const composerLauncher = factory({
  dependencies: { tabs: observeService(workspaceTabsService) },
  create: ({ tabs }) => {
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
  composerTop?: number
}

export function createComposerSessions() {
  const activity = createApplicationActivity()
  let homeCount = 0
  const activeKey = signal<string>()
  const homeChat = signal({ revision: 0, focus: false })
  const selection = signal<ChatSelection>()
  const reasoning = signal<string>()

  let lastSelection: ChatSelection | undefined
  return {
    activity,
    activeKey,
    homeChat,
    attachHome(key: string, onLeave: () => void) {
      homeCount++
      activeKey.value = key
      return () => {
        if (--homeCount) return
        if (activeKey.peek() === key) activeKey.value = undefined
        onLeave()
      }
    },
    startHomeChat() {
      selection.value = undefined
      homeChat.value = { revision: homeChat.peek().revision + 1, focus: true }
    },
    clearHomeFocus() {
      homeChat.value = { ...homeChat.peek(), focus: false }
    },
    selection,
    reasoning,
    setReasoning(mode?: string) {
      reasoning.value = mode
    },
    setActiveKey(key?: string) {
      activeKey.value = key
    },
    select(
      project: ChatProject,
      conversationId?: string,
      composerTop?: number
    ) {
      selection.value = {
        project,
        conversationId: conversationId ?? null,
        composerTop,
      }
    },
    takeSelection(request: ChatSelection | undefined) {
      if (!request || request === lastSelection) return
      lastSelection = request
      return request.conversationId
    },
    cancel(request: ChatSelection | undefined) {
      if (request && selection.peek() === request) selection.value = undefined
    },
    reset(this: void) {
      lastSelection = undefined
      selection.value = undefined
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
  create: () => {
    const chats = createComposerSessions()
    return {
      items: [provide(homeComposerPrompts, chats)],
      dispose: chats.reset,
    }
  },
})
