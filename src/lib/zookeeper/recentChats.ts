import { signal } from '@preact/signals-core'
import {
  parseResourceName,
  type ResourceDirectory,
} from '@src/lib/resources/directory'
import { getCatalogProjectDisplayName } from '@src/lib/projectLibraries/catalog'
import {
  firstPromptKey,
  type DraftRequest,
  type FirstPrompt,
} from '@src/lib/zookeeper/composerDrafts'
import { summarizePrompt } from '@src/lib/zookeeper/conversationStatus'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import {
  conversationProjectPath,
  type ProjectConversationSummary,
} from '@src/lib/zookeeper/registry/projectConversations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export const chatViews = ['Recent', 'By project'] as const
type ChatView = (typeof chatViews)[number]

const viewFile = parseResourceName('chat-view.txt')

/** Storage supplies an initial value. Subsequent choices seed newly opened
 * Areas without changing another Area's current view. */
export function createChatViewPreference(
  directory?: Pick<ResourceDirectory, 'read' | 'write'>
) {
  const initial = signal<ChatView>('Recent')
  let latest: ChatView | undefined
  let writes = Promise.resolve()
  return {
    async load() {
      if (!directory || viewFile instanceof Error) return
      try {
        const saved = await directory.read(viewFile)
        if (saved === 'By project') initial.value = saved
      } catch {
        // Unavailable storage leaves the session default in effect.
      }
    },
    open() {
      const selected = signal(latest)
      return {
        get view() {
          return selected.value ?? initial.value
        },
        choose(next: ChatView) {
          selected.value = next
          latest = next
          if (!directory || viewFile instanceof Error) return
          // Serialize rapid toggles so the last choice wins on disk too.
          writes = writes
            .then(() => directory.write(viewFile, next))
            .catch(() => {
              // Keep the choice in memory and allow the next write to retry.
            })
          return writes
        },
      }
    },
  }
}

export interface RecentChat {
  key: string
  project?: ProjectCatalogEntry
  projectName: string
  id?: string
  label: string
  status: ProjectConversationSummary['status']
  queuedPromptCount?: number
  updatedAt: number
}

export function chatRows(
  projects: readonly ProjectCatalogEntry[],
  summaries: (
    project: ProjectCatalogEntry
  ) => readonly ProjectConversationSummary[],
  drafts: readonly FirstPrompt[],
  requested?: DraftRequest
) {
  const rows = new Map<string, RecentChat>()
  const byPath = new Map<string, ProjectCatalogEntry>()
  for (const project of projects) {
    const path = conversationProjectPath(project)
    if (!path) continue
    byPath.set(path, project)
    for (const chat of summaries(project)) {
      const previous = rows.get(chat.id)
      if (previous && previous.updatedAt > chat.updatedAt) continue
      rows.set(chat.id, {
        ...chat,
        key: conversationKey(path, chat.id),
        project,
        projectName: getCatalogProjectDisplayName(project),
      })
    }
  }
  function addDraft(projectPath?: string, draft?: FirstPrompt) {
    const project = projectPath ? byPath.get(projectPath) : undefined
    if (projectPath && !project) return
    const key = firstPromptKey(projectPath)
    rows.set(key, {
      key,
      project,
      projectName: project
        ? getCatalogProjectDisplayName(project)
        : 'New project',
      label: draft ? (summarizePrompt(draft.text) ?? 'Attachment') : 'New chat',
      status: 'idle',
      updatedAt: draft?.updatedAt ?? 0,
    })
  }
  for (const draft of drafts) addDraft(draft.projectPath, draft)
  if (requested && !rows.has(requested.key)) addDraft(requested.projectPath)
  const pinned = requested && rows.get(requested.key)
  if (pinned) rows.delete(pinned.key)
  const sorted = [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  if (pinned) sorted.unshift(pinned)
  return sorted
}

export function filterChats(rows: readonly RecentChat[], search: string) {
  const query = search.trim().normalize().toLowerCase()
  if (!query) return rows
  return rows.filter(
    ({ label, projectName }) =>
      label.normalize().toLowerCase().includes(query) ||
      projectName.normalize().toLowerCase().includes(query)
  )
}

export function chatsByProject(rows: readonly RecentChat[]) {
  const groups = new Map<string, RecentChat[]>()
  for (const row of rows) {
    const path = row.project ? conversationProjectPath(row.project) : undefined
    const key = firstPromptKey(path)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

// Historical responses are a baseline, including replays that resolve an unknown status.
export function trackUnread() {
  let previous = new Map<string, RecentChat>()
  let unread = new Set<string>()
  return {
    update(rows: readonly RecentChat[], activeKey?: string) {
      const next = new Set<string>()
      for (const row of rows) {
        if (!row.id || row.key === activeKey) continue
        const prior = previous.get(row.id)
        const outcome =
          row.status === 'complete' ||
          row.status === 'question' ||
          row.status === 'error'
        if (
          unread.has(row.key) ||
          (prior &&
            prior.status !== 'unknown' &&
            outcome &&
            (prior.status !== row.status || prior.updatedAt < row.updatedAt))
        )
          next.add(row.key)
      }
      previous = new Map(
        rows.flatMap((row) => (row.id ? [[row.id, row] as const] : []))
      )
      unread = next
      return next
    },
  }
}
