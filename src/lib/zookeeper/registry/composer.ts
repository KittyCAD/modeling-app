import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { signal } from '@preact/signals-core'
import type { ChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import { factory, provide, service } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { revealArea } from '@src/lib/workspaces/layout'
import { commandLauncherService } from '@src/lib/commands/launcher'

export const composerLauncherService = service<{
  attach(open: () => void): () => void
}>('zookeeper.composer-launcher')

export const composerLauncher = factory({
  dependencies: { tabs: observeService(workspaceTabsService) },
  create: ({ tabs }) => {
    let pendingFocus = false
    let current: (() => void) | undefined
    return {
      items: [
        provide(composerLauncherService, {
          attach(open) {
            current = open
            if (pendingFocus) {
              pendingFocus = false
              open()
            }
            return () => {
              if (current === open) current = undefined
            }
          },
        }),
        provide(commandLauncherService, {
          open() {
            const active = tabs.current.peek()?.library.active.peek()
            if (active && !active.arranging.peek()) {
              const root = active.get()
              const visible = revealArea(root, 'home.composer')
              if (visible !== root) {
                pendingFocus = true
                active.set(visible)
                requestAnimationFrame(() => {
                  if (pendingFocus && current) {
                    pendingFocus = false
                    current()
                  }
                })
                return true
              }
            }
            if (!current) return false
            current()
            return true
          },
        }),
      ],
    }
  },
})

type HomePrompt = {
  text: string
  mode?: string
  attachments: File[]
  composerTop?: number
}
type Selection = { project: ChatProject; conversationId: string | null }

export function createComposerSessions() {
  const activity = createApplicationActivity()
  const pending = new Map<string, HomePrompt>()
  const activeKey = signal<string>()
  const homeChat = signal({ revision: 0, focus: false })
  const selection = signal<Selection>()
  const reasoning = signal<string>()

  let lastSelection: Selection | undefined
  return {
    activity,
    activeKey,
    homeChat,
    startHomeChat() {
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
    select(project: ChatProject, conversationId?: string) {
      selection.value = { project, conversationId: conversationId ?? null }
    },
    takeSelection(request: Selection | undefined) {
      if (!request || request === lastSelection) return
      lastSelection = request
      return request.conversationId
    },
    store(path: string, prompt: HomePrompt) {
      pending.set(path, prompt)
      return () => {
        if (pending.get(path) === prompt) pending.delete(path)
      }
    },
    take(path: string) {
      const prompt = pending.get(path)
      pending.delete(path)
      return prompt
    },
    dispose(this: void) {
      activity.clear()
      pending.clear()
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
      dispose: chats.dispose,
    }
  },
})
