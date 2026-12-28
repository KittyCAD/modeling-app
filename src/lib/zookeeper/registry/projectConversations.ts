import {
  createProjectChatCache,
  type ChatDirectory,
} from '@src/lib/zookeeper/projectChatCache'
import { computed, signal } from '@preact/signals-core'
import type { ConversationSummary } from '@src/lib/zookeeper/conversationCatalog'
import type { ConversationReplayEntry } from '@src/lib/zookeeper/conversationReplay'
import {
  shouldListConversation,
  type ConversationStatus,
} from '@src/lib/zookeeper/conversationStatus'
import { readProjectConversationIds } from '@src/lib/zookeeper/zookeeperConversationStore'
import {
  conversationKey,
  type PreparingQuickPrompt,
} from '@src/lib/zookeeper/registry/contract'
import type { ZookeeperSessionController } from '@src/lib/zookeeper/registry/controller'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function conversationProjectPath(project: ProjectCatalogEntry) {
  return project.localProjectPath ?? project.projectPath
}

export interface ProjectConversationSummary {
  id: string
  label: string
  summaryLoading: boolean
  status: ConversationStatus | 'unknown'
  question?: string
  preparing: boolean
  queuedPromptCount: number
  updatedAt: number
}

interface ProjectConversationInputs {
  path: string
  controller?: ZookeeperSessionController
  savedIds?: readonly string[]
  catalog: ReadonlyMap<string, ConversationSummary>
  replays?: ReadonlyMap<string, ConversationReplayEntry>
  preparingPrompts: ReadonlyMap<string, PreparingQuickPrompt>
}

function savedConversationIds({
  controller,
  savedIds,
}: ProjectConversationInputs) {
  const liveIds = controller?.conversationIds.value
  return liveIds?.length ? liveIds : (savedIds ?? [])
}

function conversationRows(
  inputs: ProjectConversationInputs,
  discoveryLimit = 0,
  pendingReplays?: ReadonlyMap<string, number>
) {
  const { path, controller, catalog, replays, preparingPrompts } = inputs
  const ids = savedConversationIds(inputs).toReversed()
  const currentId = controller?.currentConversationId.value
  if (currentId && !ids.includes(currentId)) ids.unshift(currentId)
  // Keep the discovery candidates stable when a replay reveals an empty chat.
  const discoveryIds = ids
    .slice(0, discoveryLimit + 1)
    .filter((id) => id !== currentId)
    .slice(0, discoveryLimit)

  const details = controller?.conversationDetails.value
  const quickPrompt = controller?.quickPromptPreview.value
  const queuedPromptCounts = controller?.queuedPromptCounts.value
  return ids
    .flatMap((id, index) => {
      const isCurrent = id === currentId
      const remote = catalog.get(id)
      const live = details?.get(id)
      const remoteAt = remote?.updatedAt ?? 0
      const needsReplay = !live?.status || remoteAt > (live.updatedAt ?? 0)
      const cachedReplay = replays?.get(id)
      const replay =
        needsReplay &&
        !(isCurrent && live?.status) &&
        cachedReplay?.updatedAt === remoteAt
          ? cachedReplay
          : undefined
      const preparing = preparingPrompts.get(conversationKey(path, id))
      const queued =
        quickPrompt?.conversationId === id ? quickPrompt : undefined
      const quickPromptPending = Boolean(preparing || queued)
      const summary =
        preparing?.summary ??
        queued?.summary ??
        replay?.summary ??
        live?.summary
      let status = replay?.status ?? live?.status ?? ('unknown' as const)
      if (
        quickPromptPending ||
        (isCurrent && controller?.isResumingInterruptedTurn.value)
      ) {
        status = 'working'
      }
      const canDiscover = discoveryIds.includes(id)
      const needsDiscovery =
        canDiscover && !remote && !live?.status && !replay && !isCurrent
      if (
        !needsDiscovery &&
        !shouldListConversation({
          summary,
          firstPrompt: remote?.summary,
          status,
        })
      )
        return []

      let question: string | undefined
      if (status === 'question' || quickPromptPending) {
        question = replay ? replay.question : live?.question
      }
      return [
        {
          summary: {
            id,
            label:
              summary ||
              remote?.summary ||
              `Conversation ${ids.length - index}`,
            summaryLoading: !summary && pendingReplays?.get(id) === remoteAt,
            status,
            question,
            preparing: quickPromptPending,
            queuedPromptCount: queuedPromptCounts?.get(id) ?? 0,
            updatedAt: Math.max(live?.updatedAt ?? 0, remoteAt),
          } satisfies ProjectConversationSummary,
          replayAt:
            needsReplay &&
            !isCurrent &&
            !quickPromptPending &&
            (remote || canDiscover)
              ? remoteAt
              : undefined,
        },
      ]
    })
    .toSorted((a, b) => b.summary.updatedAt - a.summary.updatedAt)
}

export function listProjectConversations(
  inputs: ProjectConversationInputs,
  pendingReplays: ReadonlyMap<string, number>
) {
  return conversationRows(inputs, 0, pendingReplays).map(
    ({ summary }) => summary
  )
}

export function addConversationReplayCandidates(
  candidates: Map<string, number>,
  inputs: ProjectConversationInputs,
  limit: number,
  discoverMissing: boolean
) {
  for (const { summary, replayAt } of conversationRows(
    inputs,
    discoverMissing ? limit : 0
  ).slice(0, limit)) {
    if (replayAt !== undefined) candidates.set(summary.id, replayAt)
  }
}

// Each unopened cloud project can require a metadata request and a manifest download.
const maxConcurrentReads = 4

export function createProjectConversationOverviews() {
  const entries = signal<ReadonlyMap<string, readonly string[]>>(new Map())
  const requests = new Map<string, { revision: string }>()
  let fileOperations: FileOperationsRegistryService | undefined
  let scope: string | undefined
  let storage: ChatDirectory | undefined
  let cache: ReturnType<typeof createProjectChatCache> | undefined

  const observers = signal(0)
  const observed = computed(() => observers.value > 0)
  const discovering = signal(false)
  const pending: Array<() => Promise<void>> = []
  const active = new Set<() => Promise<void>>()

  function observe() {
    observers.value = observers.peek() + 1
    return () => {
      observers.value = observers.peek() - 1
    }
  }

  function drain() {
    while (active.size < maxConcurrentReads && pending.length) {
      const read = pending.pop()
      if (!read) break
      active.add(read)
      void read().finally(() => {
        if (active.delete(read)) drain()
      })
    }
    if (!active.size) cache?.flush()
    discovering.value = active.size > 0
  }

  function clear() {
    cache?.flush()
    cache = undefined
    pending.length = 0
    active.clear()
    discovering.value = false
    requests.clear()
    entries.value = new Map()
  }

  function refresh({
    directory,
    projects,
    files,
    environment,
    account,
  }: {
    directory?: ChatDirectory
    projects: readonly ProjectCatalogEntry[]
    files: FileOperationsRegistryService | undefined
    environment: string
    account: string | undefined
  }) {
    const nextScope = JSON.stringify([account, environment])
    if (
      scope !== nextScope ||
      fileOperations !== files ||
      storage !== directory
    ) {
      clear()
      scope = nextScope
      fileOperations = files
      storage = directory
    }
    if (!account || !files) return
    // A collapsed Area stays mounted. Retain results and let started reads finish,
    // but rebuild queued work from the latest catalog when a view opens again.
    pending.length = 0
    const visible = observed.value
    if (!visible && !requests.size && !entries.peek().size) {
      discovering.value = false
      return
    }
    if (
      visible &&
      directory &&
      projects.some((p) => p.projectSettingsRevision)
    ) {
      cache ??= createProjectChatCache(directory)
      if (!cache.ready.value) {
        discovering.value = true
        return
      }
    }
    let updated: Map<string, readonly string[]> | undefined
    const paths = new Set<string>()
    for (const project of projects) {
      const path = conversationProjectPath(project)
      if (!path || paths.has(path)) continue
      paths.add(path)
      // Thumbnail updates can replace catalog entries without changing project settings.
      const revision = JSON.stringify([
        project.id,
        project.projectSettingsRevision ?? project.modified,
        project.remoteProjectId,
        project.projectSettingsPath,
        Boolean(project.readProjectSettings),
      ])
      if (requests.get(path)?.revision === revision) continue
      requests.delete(path)
      // A changed manifest may have removed a chat. Never show its cached IDs
      // while the replacement is pending or if the new read fails.
      if (project.projectSettingsRevision && entries.peek().has(path)) {
        updated ??= new Map(entries.peek())
        updated.delete(path)
      }
      if (!visible) continue
      const { remoteProjectId, projectSettingsRevision } = project
      if (remoteProjectId && projectSettingsRevision) {
        const saved = cache?.lookup(remoteProjectId, projectSettingsRevision)
        if (saved) {
          requests.set(path, { revision })
          updated ??= new Map(entries.peek())
          updated.set(path, saved)
          continue
        }
      }
      pending.push(async () => {
        const request = { revision }
        requests.set(path, request)
        try {
          const { ids, revision: downloaded } =
            await readProjectConversationIds(
              files,
              path,
              environment,
              project.readProjectSettings
            )
          if (requests.get(path) !== request) return
          if (
            remoteProjectId &&
            downloaded &&
            downloaded === projectSettingsRevision
          ) {
            cache?.remember(remoteProjectId, downloaded, ids)
          }
          entries.value = new Map(entries.peek()).set(path, ids)
        } catch {
          if (requests.get(path) !== request) return
          requests.delete(path)
          const loaded = entries.peek()
          if (!loaded.has(path)) entries.value = new Map(loaded).set(path, [])
        }
      })
    }
    if (updated) entries.value = updated
    pending.reverse()
    drain()
    for (const path of requests.keys()) {
      if (!paths.has(path)) requests.delete(path)
    }
    const loaded = entries.peek()
    const remaining = new Map([...loaded].filter(([path]) => paths.has(path)))
    if (remaining.size !== loaded.size) entries.value = remaining
  }

  return { entries, refresh, clear, observe, discovering }
}
