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
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

export function conversationProjectPath(project: HomeProjectEntry) {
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
    discovering.value = active.size > 0
  }

  function clear() {
    pending.length = 0
    active.clear()
    discovering.value = false
    requests.clear()
    entries.value = new Map()
  }

  function refresh({
    projects,
    files,
    environment,
    account,
  }: {
    projects: readonly HomeProjectEntry[]
    files: FileOperationsRegistryService | undefined
    environment: string
    account: string | undefined
  }) {
    const nextScope = JSON.stringify([account, environment])
    if (scope !== nextScope || fileOperations !== files) {
      clear()
      scope = nextScope
      fileOperations = files
    }
    if (!account || !files) return
    // A collapsed Area stays mounted. Retain results and let started reads finish,
    // but rebuild queued work from the latest catalog when a view opens again.
    pending.length = 0
    const visible = observed.value
    if (!visible && !requests.size && !entries.peek().size) return
    const paths = new Set<string>()
    for (const project of projects) {
      const path = conversationProjectPath(project)
      if (!path || paths.has(path)) continue
      paths.add(path)
      // Thumbnail updates can replace catalog entries without changing project settings.
      const revision = JSON.stringify([
        project.id,
        project.modified,
        project.projectSettingsPath,
        Boolean(project.readProjectSettings),
      ])
      if (requests.get(path)?.revision === revision) continue
      requests.delete(path)
      if (!visible) continue
      pending.push(async () => {
        const request = { revision }
        requests.set(path, request)
        try {
          const ids = await readProjectConversationIds(
            files,
            path,
            environment,
            project.readProjectSettings
          )
          if (requests.get(path) !== request) return
          entries.value = new Map(entries.peek()).set(path, ids)
        } catch {
          if (requests.get(path) !== request) return
          requests.delete(path)
          const loaded = entries.peek()
          if (!loaded.has(path)) entries.value = new Map(loaded).set(path, [])
        }
      })
    }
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
