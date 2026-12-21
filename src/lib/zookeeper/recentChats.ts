import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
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
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

export const chatViews = ['Recent', 'By project'] as const
type ChatView = (typeof chatViews)[number]

export function createChatViewPreference(accountId?: string) {
  const key = accountId && `zds.zookeeper.user.${accountId}.chatView`
  let view: ChatView = 'Recent'
  try {
    if (key && localStorage.getItem(key) === 'By project') view = 'By project'
  } catch {
    // Storage can be unavailable in a restricted browser.
  }
  return {
    get current() {
      return view
    },
    remember(next: ChatView) {
      view = next
      if (!key) return
      try {
        localStorage.setItem(key, next)
      } catch {
        // The choice still survives project switches in this session.
      }
    },
  }
}

export interface RecentChat {
  key: string
  project?: HomeProjectEntry
  projectName: string
  id?: string
  label: string
  blank?: boolean
  status: ProjectConversationSummary['status']
  queuedPromptCount?: number
  updatedAt: number
}

export function chatRows(
  projects: readonly HomeProjectEntry[],
  summaries: (
    project: HomeProjectEntry
  ) => readonly ProjectConversationSummary[],
  drafts: readonly FirstPrompt[],
  requested?: DraftRequest
) {
  const rows = new Map<string, RecentChat>()
  const byPath = new Map<string, HomeProjectEntry>()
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
        projectName: getHomeProjectDisplayName(project),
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
      projectName: project ? getHomeProjectDisplayName(project) : 'New project',
      label: draft ? (summarizePrompt(draft.text) ?? 'Attachment') : 'New chat',
      blank: !draft,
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
  const query = search.trim().toLowerCase()
  if (!query) return rows
  return rows.filter(
    ({ label, projectName }) =>
      label.toLowerCase().includes(query) ||
      projectName.toLowerCase().includes(query)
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
