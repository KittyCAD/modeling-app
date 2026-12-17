import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { contribute, factory, provide, service } from 'plankton'
import { lazy } from 'react'
import { authService } from '@src/lib/auth/registry/contract'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { firstPrompts } from '@src/lib/zookeeper/components/composerDraft'
import {
  chatRows,
  trackUnread,
  type RecentChat,
} from '@src/lib/zookeeper/recentChats'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { zookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import {
  conversationProjectPath,
  listProjectConversations,
  type ProjectConversationSummary,
} from '@src/lib/zookeeper/registry/projectConversations'
import {
  homeProjectEntriesFacet,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import { observe, observeService } from '@src/registry/inputs'

const RecentChats = lazy(async () => ({
  default: (await import('@src/lib/zookeeper/components/RecentChats'))
    .RecentChats,
}))

export const recentChatsService = service<{
  projects: ReadonlySignal<readonly HomeProjectEntry[]>
  rows: ReadonlySignal<readonly RecentChat[]>
  unread: ReadonlySignal<ReadonlySet<string>>
}>('zookeeper.recent-chats')

export const recentChatsArea = factory({
  dependencies: {
    auth: observeService(authService),
    projects: observe(homeProjectEntriesFacet),
    home: observeService(zookeeperHomeService),
    composer: observeService(homeComposerPrompts),
  },
  create({ auth, projects, home, composer }) {
    const unread = signal<ReadonlySet<string>>(new Set())
    const inbox = trackUnread()
    const availableProjects = computed(() => {
      const entries = new Map<string, HomeProjectEntry>()
      for (const project of projects.value) {
        const path = conversationProjectPath(project)
        if (path) entries.set(path, project)
      }
      // New projects can start a conversation before their library refreshes.
      for (const { opening } of composer.current.value?.connections.value ??
        []) {
        const { contents, storage, metadata } = opening.project.value
        if (entries.has(contents.path)) continue
        entries.set(contents.path, {
          id: storage?.projectId ?? contents.path,
          source: storage ? 'remote' : 'local',
          status: storage ? 'cloud-only' : 'local',
          projectPath: contents.path,
          localProjectPath: storage ? undefined : contents.path,
          remoteProjectId: storage?.projectId,
          name: contents.name,
          title: metadata.title,
          readWriteAccess: metadata.readWriteAccess,
          defaultFile: metadata.defaultFile,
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
        firstPrompts.value
      )
    )
    const recent = new Map<string, Map<string, ProjectConversationSummary>>()
    let account: string | undefined
    function updateRows() {
      const user = auth.current.value
      const id = user?.isLoggedIn.value ? user.user.value?.id : undefined
      if (account !== id) {
        account = id
        recent.clear()
      }
      const summaries = new Map<string, ProjectConversationSummary[]>()
      for (const project of availableProjects.value) {
        const path = conversationProjectPath(project)
        if (path)
          summaries.set(path, [
            ...(home.current.value?.conversationsFor(project) ?? []),
          ])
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
      for (const { controller } of composer.current.value?.connections.value ??
        []) {
        const path = controller.projectPath
        const entries = summaries.get(path)
        if (!entries) continue
        const live = listProjectConversations(
          { path, controller, catalog: new Map(), preparingPrompts: new Map() },
          new Map()
        )
        for (const entry of live) {
          if (entry.status === 'working') continue
          const finished =
            recent.get(path) ?? new Map<string, ProjectConversationSummary>()
          const previous = finished.get(entry.id)
          if (!previous || previous.updatedAt <= entry.updatedAt)
            finished.set(entry.id, entry)
          recent.set(path, finished)
        }
        entries.push(...live)
      }
      loaded.value = summaries
    }
    const autoCollapsed = signal(true)
    const area = {
      id: 'zookeeper.recent',
      scope: 'global',
      label: 'Recent Chats',
      icon: 'chat',
      empty: autoCollapsed,
      badge: computed(() => unread.value.size),
      Component: RecentChats,
    } as const
    return {
      items: [
        provide(recentChatsService, {
          projects: availableProjects,
          rows,
          unread,
        }),
        contribute(workspaceAreasFacet, () => area),
      ],
      start() {
        const stopRows = effect(updateRows)
        const stopInbox = effect(() => {
          const chats = rows.value
          const activeKey = composer.current.value?.activeKey.value
          unread.value = inbox.update(chats, activeKey)
          // Don't shift the composer sideways as its first draft enters the list.
          const onlyDraft = chats.length === 1 && !chats[0].id
          if (!onlyDraft || chats[0].key !== activeKey)
            autoCollapsed.value = chats.length === 0
        })
        return () => {
          stopInbox()
          stopRows()
        }
      },
    }
  },
})
