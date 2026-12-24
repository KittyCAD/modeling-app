import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { visibleHomeLibraries } from '@src/lib/homeProjects/visibility'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import type { Project } from '@src/lib/projectSession/next/types'
import { SearchablePicker } from '@src/lib/searchablePicker/SearchablePicker'
import { recentChatsService } from '@src/lib/zookeeper/registry/recentChats'
import {
  homeProjectEntriesFacet,
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { firstPromptKey } from '@src/lib/zookeeper/composerDrafts'

export function HomeProjectPicker({
  project,
  locked = false,
  existingChat = false,
}: {
  project?: Project
  locked?: boolean
  existingChat?: boolean
}) {
  useSignals()
  const { registry } = useApp()
  const navigation = useRecentChatNavigation()
  const title = project?.metadata.title ?? 'New project'
  if (locked)
    return (
      <div
        title={title}
        className="flex min-w-0 items-center gap-1 rounded px-1.5 py-1 text-xs text-2"
      >
        <CustomIcon
          name="lockClosed"
          className="h-4 w-4 shrink-0"
          aria-label="Project locked"
          role="img"
        />
        <span className="truncate">{title}</span>
      </div>
    )
  const { ids } = visibleHomeLibraries(registry)
  const entries =
    registry.optional(recentChatsService)?.projects.value ??
    registry.observe(homeProjectEntriesFacet).value
  if (!project && !entries.length && ids.size) {
    const loading = registry.observe(homeProjectLoadingLibraryIdsFacet).value
    const settled = registry.observe(homeProjectSettledLibraryIdsFacet).value
    if (
      registry.optional(cloudStorageService)?.projectListStatus.value !==
        'failed' &&
      [...ids].every((id) => settled.includes(id) && !loading.includes(id))
    )
      return null
  }
  const projects = entries.filter(
    (entry) =>
      entry.readWriteAccess &&
      (entry.localProjectPath || entry.remoteProjectId) &&
      (!entry.libraryIds?.length || entry.libraryIds.some((id) => ids.has(id)))
  )
  const labels = projects.map(getHomeProjectDisplayName)
  const counts = new Map([['New project', 1]])
  for (const label of labels.map((name) => name.normalize()))
    counts.set(label, (counts.get(label) ?? 0) + 1)
  const path = project?.contents.path
  const current = path
    ? projects.find((entry) => conversationProjectPath(entry) === path)
    : undefined
  return (
    <SearchablePicker
      label="Project"
      buttonLabel="Choose project"
      placement="inline"
      value={current?.id ?? (path ? 'current' : 'new')}
      fallbackLabel={title}
      options={[
        { id: 'new', label: 'New project', icon: 'plus' },
        ...projects.map((entry, i) => ({
          id: entry.id,
          label:
            !entry.remoteProjectId || counts.get(labels[i].normalize()) === 1
              ? labels[i]
              : `${entry.remoteProjectId.slice(-8)} · ${labels[i]}`,
        })),
      ]}
      onChange={(id) => {
        const next = projects.find((entry) => entry.id === id)
        const destination = next && conversationProjectPath(next)
        if (destination === path) return
        const current = registry.required(composerDraftService).current
        const drafts = current.peek()
        const sessions = registry.optional(homeComposerPrompts)
        const drafting =
          sessions?.draftRequest.peek()?.key === firstPromptKey(path)
        void navigation.open(next).then((opened) => {
          if (!opened || existingChat || current.peek() !== drafts) return
          const resume = drafts.firstPrompts
            .peek()
            .some((draft) => draft.projectPath === destination)
          if (!resume) drafts.moveFirstPrompt(path, destination)
          if (drafting) sessions?.startDraft(destination)
        })
      }}
    />
  )
}
