import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { contribute, factory, provide, service } from 'plankton'
import { lazy } from 'react'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { authService } from '@src/lib/auth/registry/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import {
  chatRows,
  createChatViewPreference,
  trackUnread,
  type RecentChat,
} from '@src/lib/zookeeper/recentChats'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import {
  projectConnectionsService,
  zookeeperHomeService,
} from '@src/lib/zookeeper/registry/contract'
import {
  conversationProjectPath,
  type ProjectConversationSummary,
} from '@src/lib/zookeeper/registry/projectConversations'
import {
  homeProjectEntriesFacet,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { observe, observeService } from '@src/registry/inputs'

const RecentChats = lazy(async () => ({
  default: (await import('@src/lib/designAreas/RecentChats')).RecentChats,
}))

export const recentChatsService = service<{
  projects: ReadonlySignal<readonly HomeProjectEntry[]>
  rows: ReadonlySignal<readonly RecentChat[]>
  unread: ReadonlySignal<ReadonlySet<string>>
  viewPreference: ReadonlySignal<ReturnType<typeof createChatViewPreference>>
}>('zookeeper.recent-chats')

export const recentChatsArea = factory({
  dependencies: {
    collection: personalStorage,
    auth: observeService(authService),
    projects: observe(homeProjectEntriesFacet),
    home: observeService(zookeeperHomeService),
    connections: observeService(projectConnectionsService),
    composer: observeService(homeComposerPrompts),
    drafts: observeService(composerDraftService),
  },
  create({ collection, auth, projects, home, connections, composer, drafts }) {
    const unread = signal<ReadonlySet<string>>(new Set())
    const inbox = trackUnread()
    const availableProjects = computed(() => {
      const entries = new Map<string, HomeProjectEntry>()
      for (const project of projects.value) {
        const path = conversationProjectPath(project)
        if (path) entries.set(path, project)
      }
      // New projects can start a conversation before their library refreshes.
      for (const project of connections.current.value?.projects() ?? []) {
        const { path, cloudProjectId, name, title, readWriteAccess } = project
        if (entries.has(path)) continue
        entries.set(path, {
          id: cloudProjectId ?? path,
          source: cloudProjectId ? 'remote' : 'local',
          status: cloudProjectId ? 'cloud-only' : 'local',
          projectPath: path,
          localProjectPath: cloudProjectId ? undefined : path,
          remoteProjectId: cloudProjectId,
          name,
          title,
          readWriteAccess,
        })
      }
      return [...entries.values()]
    })
    const loaded = signal(new Map<string, ProjectConversationSummary[]>())
    const rows = computed(() =>
      chatRows(
        availableProjects.value,
        (project) =>
          loaded.value.get(conversationProjectPath(project) ?? '') ?? [],
        drafts.current.value?.current.value.firstPrompts.value ?? [],
        composer.current.value?.draftRequest.value
      )
    )
    const recent = new Map<string, Map<string, ProjectConversationSummary>>()
    const resources = collection('zookeeper')
    const accountId = computed(() => {
      const session = auth.current.value
      return session?.isLoggedIn.value ? session.user.value?.id : undefined
    })
    const viewPreference = signal(createChatViewPreference())
    let account: string | undefined
    function updateRows() {
      const id = accountId.value
      if (account !== id) {
        account = id
        recent.clear()
      }
      const summaries = new Map<string, ProjectConversationSummary[]>()
      for (const project of availableProjects.value) {
        const path = conversationProjectPath(project)
        if (!path) continue
        const chats = home.current.value?.conversationsFor(project) ?? []
        summaries.set(path, [...chats])
        const controller = connections.current.value?.forPath(path)
        if (!controller) continue
        for (const chat of chats) {
          // A failed send is local to the queue. Don't cache it as an
          // answer after the user retries or removes it.
          if (
            chat.status === 'working' ||
            (chat.status === 'error' &&
              controller.currentConversationId.value === chat.id &&
              controller.queue.value.some(
                (message) => message.preparationFailed
              ))
          ) {
            // While encoding or reconnecting, the live prompt can still have
            // the previous answer's timestamp. That answer is no longer current.
            if (controller.currentConversationId.value === chat.id)
              recent.get(path)?.delete(chat.id)
            continue
          }
          if (chat.status === 'unknown') continue
          const finished =
            recent.get(path) ?? new Map<string, ProjectConversationSummary>()
          const previous = finished.get(chat.id)
          if (!previous || previous.updatedAt <= chat.updatedAt)
            finished.set(chat.id, chat)
          recent.set(path, finished)
        }
      }
      // Keep outcomes after idle controllers disconnect, until library history catches up.
      for (const [path, finished] of recent) {
        const entries = summaries.get(path)
        if (!entries) {
          recent.delete(path)
          continue
        }
        entries.push(...finished.values())
      }
      loaded.value = summaries
    }
    const area = {
      id: 'zookeeper.recent',
      zookeeper: { placement: 'left' },
      scope: 'global',
      label: 'Chats',
      icon: 'chat',
      badge: computed(() => unread.value.size),
      Component: RecentChats,
    } as const
    return {
      items: [
        provide(recentChatsService, {
          projects: availableProjects,
          rows,
          unread,
          viewPreference,
        }),
        contribute(workspaceAreasFacet, () => area),
      ],
      start() {
        const stopPreference = effect(() => {
          const id = accountId.value
          const scope = resources.value
          const preference = createChatViewPreference(
            scope?.accountId === id ? scope?.directory : undefined
          )
          viewPreference.value = preference
          void preference.load()
        })
        const stopRows = effect(updateRows)
        const stopInbox = effect(() => {
          const chats = rows.value
          const activeKey = composer.current.value?.activeKey.value
          unread.value = inbox.update(chats, activeKey)
        })
        return () => {
          stopPreference()
          stopInbox()
          stopRows()
        }
      },
    }
  },
})
