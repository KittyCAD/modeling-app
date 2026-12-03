import { signal } from '@preact/signals-core'
import type { ConversationSummary } from '@src/lib/zookeeper/conversationCatalog'
import {
  shouldListConversation,
  type ConversationStatus,
} from '@src/lib/zookeeper/conversationStatus'
import {
  readProjectConversationOverview,
  type ProjectConversationOverview,
} from '@src/lib/zookeeper/zookeeperConversationStore'
import {
  quickPromptKey,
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
  status: ConversationStatus | 'unknown'
  question?: string
  preparing: boolean
  queuedPromptCount: number
  updatedAt: number
}

export function listProjectConversations({
  path,
  controller,
  saved,
  catalog,
  preparingPrompts,
}: {
  path: string
  controller?: ZookeeperSessionController
  saved?: ProjectConversationOverview
  catalog: ReadonlyMap<string, ConversationSummary>
  preparingPrompts: ReadonlyMap<string, PreparingQuickPrompt>
}): ProjectConversationSummary[] {
  const liveIds = controller?.conversationIds.value
  const ids = (liveIds?.length ? liveIds : (saved?.ids ?? [])).toReversed()
  const currentId = controller?.currentConversationId.value
  if (currentId && !ids.includes(currentId)) ids.unshift(currentId)

  const details = controller?.conversationDetails.value
  const quickPrompt = controller?.quickPromptPreview.value
  const queuedPromptCounts = controller?.queuedPromptCounts.value
  return ids
    .flatMap((id, index) => {
      const isCurrent = id === currentId
      const remote = catalog.get(id)
      const live = details?.get(id)
      const savedState = saved?.states.get(id)
      const preparing = preparingPrompts.get(quickPromptKey(path, id))
      const queued =
        quickPrompt?.conversationId === id ? quickPrompt : undefined
      const quickPromptPending = Boolean(preparing || queued)
      const summary =
        preparing?.summary ??
        queued?.summary ??
        live?.summary ??
        saved?.summaries.get(id)
      let status: ProjectConversationSummary['status'] = 'unknown'
      if (
        quickPromptPending ||
        (isCurrent && controller?.isResumingInterruptedTurn.value)
      ) {
        status = 'working'
      } else {
        status = live?.status ?? savedState?.status ?? 'unknown'
      }
      if (
        !shouldListConversation({
          summary,
          firstPrompt: remote?.summary,
          status,
        })
      )
        return []

      let question: string | undefined
      if (status === 'question' || quickPromptPending) {
        question = live?.question ?? savedState?.question
      }
      return [
        {
          id,
          label:
            summary || remote?.summary || `Conversation ${ids.length - index}`,
          status,
          question,
          preparing: quickPromptPending,
          queuedPromptCount: queuedPromptCounts?.get(id) ?? 0,
          updatedAt:
            live?.updatedAt ?? savedState?.updatedAt ?? remote?.updatedAt ?? 0,
        },
      ]
    })
    .toSorted((a, b) => b.updatedAt - a.updatedAt)
}

export function createProjectConversationOverviews() {
  const entries = signal<ReadonlyMap<string, ProjectConversationOverview>>(
    new Map()
  )
  const visibleProjects = signal<ReadonlyMap<string, number>>(new Map())
  const requests = new Map<string, { revision: string }>()
  let fileOperations: FileOperationsRegistryService | undefined
  let scope: string | undefined

  function clear() {
    requests.clear()
    entries.value = new Map()
  }

  function watchProject(path: string) {
    const visible = new Map(visibleProjects.peek())
    visible.set(path, (visible.get(path) ?? 0) + 1)
    visibleProjects.value = visible
    return () => {
      const visible = new Map(visibleProjects.peek())
      const count = visible.get(path) ?? 0
      if (count > 1) visible.set(path, count - 1)
      else visible.delete(path)
      visibleProjects.value = visible
    }
  }

  function refresh({
    projects,
    files,
    environment,
    account,
    includeAllProjects,
  }: {
    projects: readonly HomeProjectEntry[]
    files: FileOperationsRegistryService | undefined
    environment: string
    account: string | undefined
    includeAllProjects: boolean
  }) {
    const nextScope = JSON.stringify([account, environment])
    if (scope !== nextScope || fileOperations !== files) {
      clear()
      scope = nextScope
      fileOperations = files
    }
    if (!account || !files) return
    const visible = visibleProjects.value
    const paths = new Set<string>()
    for (const project of projects) {
      const path = conversationProjectPath(project)
      if (!path || paths.has(path)) continue
      paths.add(path)
      if (!includeAllProjects && !visible.has(path)) continue
      // Thumbnail updates can replace catalog entries without changing project settings.
      const revision = JSON.stringify([
        project.id,
        project.modified,
        project.projectSettingsPath,
        Boolean(project.readProjectSettings),
      ])
      if (requests.get(path)?.revision === revision) continue
      const request = { revision }
      requests.set(path, request)
      void readProjectConversationOverview(
        files,
        path,
        environment,
        project.readProjectSettings
      )
        .then((overview) => {
          if (requests.get(path) !== request) return
          entries.value = new Map(entries.peek()).set(path, overview)
        })
        .catch(() => {
          if (requests.get(path) === request) requests.delete(path)
        })
    }
    for (const path of requests.keys()) {
      if (!paths.has(path)) requests.delete(path)
    }
    const loaded = entries.peek()
    const remaining = new Map([...loaded].filter(([path]) => paths.has(path)))
    if (remaining.size !== loaded.size) entries.value = remaining
  }

  return { entries, refresh, clear, watchProject }
}
