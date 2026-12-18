import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { effect, signal, type ReadonlySignal } from '@preact/signals-core'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ChatProject } from '@src/lib/zookeeper/registry/chatNavigation'
import type {
  EditorAreaGroup,
  Editor,
} from '@src/lib/editors/registry/contract'
import type { ZookeeperModel } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { factory, provide, service } from 'plankton'
import { observeService } from '@src/registry/inputs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { leaves, revealArea } from '@src/lib/workspaces/layout'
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
  attach(open: () => void): () => void
}>('zookeeper.composer-launcher')

export const composerLauncher = factory({
  dependencies: { tabs: observeService(workspaceTabsService) },
  create: ({ tabs }) => {
    let introAvailable = false
    let pendingFocus = false
    let current: (() => void) | undefined
    return {
      items: [
        provide(composerLauncherService, {
          takeIntro() {
            const available = introAvailable
            introAvailable = false
            return available
          },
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
      start() {
        introAvailable = isColdLaunch()
        if (!introAvailable) return
        // Only a composer visible in the initial workspace can play the intro.
        return effect(() => {
          if (!introAvailable) return
          const initial = tabs.current.value?.library.active.value
          if (!initial) return
          introAvailable = leaves(initial.get()).some(
            (area) => area.areaId === 'home.composer' && !area.collapsed
          )
        })
      },
    }
  },
})

type HomePrompt = {
  text: string
  mode?: string
  attachments: File[]
}
export interface ChatView {
  activeGroup: ReadonlySignal<EditorAreaGroup | undefined>
  model?: ReadonlySignal<ZookeeperModel | undefined>
  editor?: ReadonlySignal<Editor | undefined>
}
export interface ChatConnection {
  opening: OpenProjectSession
  account?: string
  controller: ZookeeperSessionController
  attach(view: ChatView): () => void
  close(): void
}
type Selection = { project: ChatProject; conversationId: string | null }

export function createComposerSessions() {
  const activity = createApplicationActivity()
  const pending = new Map<string, HomePrompt>()
  const connections = signal<readonly ChatConnection[]>([])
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
    connections,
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
    acquire(
      opening: OpenProjectSession,
      account: string | undefined,
      matches: (controller: ZookeeperSessionController) => boolean,
      create: () => ChatConnection
    ) {
      const existing = connections
        .peek()
        .find(
          (item) =>
            item.opening === opening &&
            item.account === account &&
            matches(item.controller)
        )
      const entry = existing ?? create()
      connections.value = [
        entry,
        ...connections.peek().filter((item) => item !== entry),
      ]
      return entry
    },
    remove(controller: ZookeeperSessionController) {
      connections.value = connections
        .peek()
        .filter((item) => item.controller !== controller)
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
      for (const item of connections.peek()) item.close()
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
