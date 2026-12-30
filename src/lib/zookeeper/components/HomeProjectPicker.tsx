import { useSignals } from '@preact/signals-react/runtime'
import { Combobox, Dialog } from '@headlessui/react'
import { useState } from 'react'
import type { ComposerDestination } from '@src/lib/composer/registry/contract'
import { useApp } from '@src/lib/boot'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { visibleHomeLibraries } from '@src/lib/homeProjects/visibility'
import { projectLabels } from '@src/lib/projectDisplayName'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import type { Project } from '@src/lib/projectSession/next/types'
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

export function homeDestination(
  project?: Project,
  existingChat = false
): ComposerDestination {
  return {
    kind: 'selectable',
    label: project?.metadata.title,
    menuLabel: 'Choose project…',
    renderPicker: (close) => (
      <HomeProjectPicker
        project={project}
        existingChat={existingChat}
        close={close}
      />
    ),
  }
}

const pageSize = 50

function HomeProjectPicker({
  project,
  existingChat,
  close,
}: {
  project?: Project
  existingChat: boolean
  close: () => void
}) {
  useSignals()
  const { registry } = useApp()
  const navigation = useRecentChatNavigation()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const [status, setStatus] = useState<'ready' | 'opening' | 'failed'>('ready')
  const opening = status === 'opening'
  const search = query.trim().toLowerCase()
  const { ids } = visibleHomeLibraries(registry)
  const entries =
    registry.optional(recentChatsService)?.projects.value ??
    registry.observe(homeProjectEntriesFacet).value
  const loading = registry.observe(homeProjectLoadingLibraryIdsFacet).value
  const settled = registry.observe(homeProjectSettledLibraryIdsFacet).value
  const discovering =
    !entries.length &&
    registry.optional(cloudStorageService)?.projectListStatus.value !==
      'failed' &&
    [...ids].some((id) => !settled.includes(id) || loading.includes(id))
  const projects = entries.filter(
    (entry) =>
      entry.readWriteAccess &&
      (entry.localProjectPath || entry.remoteProjectId) &&
      (!entry.libraryIds?.length || entry.libraryIds.some((id) => ids.has(id)))
  )
  const options = [
    { id: 'new', label: 'New project', icon: 'plus' as const },
    ...projects.map((entry) => ({
      id: entry.id,
      label: getHomeProjectDisplayName(entry),
      cloudId: entry.remoteProjectId,
    })),
  ]
  const labels = projectLabels(options)
  const path = project?.contents.path
  const options = [
    ...(project ? [{ label: 'New project', entry: undefined }] : []),
    ...projects
      .filter((entry) => conversationProjectPath(entry) !== path)
      .map((entry) => ({ label: getHomeProjectDisplayName(entry), entry })),
  ].filter((option) => option.label.toLowerCase().includes(search))

  async function choose({ entry }: (typeof options)[number]) {
    if (opening) return
    const destination = entry && conversationProjectPath(entry)
    const current = registry.required(composerDraftService).current
    const drafts = current.peek()
    const sessions = registry.optional(homeComposerPrompts)
    const drafting = sessions?.draftRequest.peek()?.key === firstPromptKey(path)
    setStatus('opening')
    if (!(await navigation.open(entry))) {
      setStatus('failed')
      return
    }
    if (!existingChat && current.peek() === drafts) {
      const resume = drafts.firstPrompts
        .peek()
        .some((draft) => draft.projectPath === destination)
      if (!resume) drafts.moveFirstPrompt(path, destination)
      if (drafting) sessions?.startDraft(destination)
    }
    close()
  }

  return (
    <Dialog
      open
      onClose={() => {
        if (!opening) close()
      }}
      className="relative z-[100]"
    >
      <div className="fixed inset-0 bg-black/20" aria-hidden />
      <div className="fixed inset-0 flex items-start justify-center px-3 pt-[15vh]">
        <Dialog.Panel className="studio-dialog flex w-full max-w-sm flex-col gap-2 p-3 text-sm text-default">
          <Dialog.Title className="px-1 text-sm font-medium">
            Choose project
          </Dialog.Title>
          {existingChat && (
            <p className="m-0 px-1 text-xs text-2">
              Switching projects starts a separate chat. This conversation stays
              in {project?.metadata.title}.
            </p>
          )}
          <Combobox
            disabled={opening}
            onChange={(option: (typeof options)[number]) => {
              void choose(option)
            }}
          >
            <Combobox.Input
              className="studio-field w-full px-2 py-1.5"
              aria-label="Project"
              placeholder="Search projects"
              onChange={(event) => {
                setQuery(event.currentTarget.value)
                setLimit(pageSize)
              }}
              onKeyDownCapture={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.stopPropagation()
                  close()
                }
              }}
            />
            <Combobox.Options
              static
              className="m-0 max-h-[50vh] list-none overflow-y-auto p-0"
            >
              {options.slice(0, limit).map((option) => (
                <Combobox.Option
                  key={option.entry ? 'project:' + option.entry.id : 'new'}
                  value={option}
                  className={({ active }) =>
                    'cursor-pointer truncate rounded-md px-2 py-1.5 ' +
                    (active ? 'bg-chat/15' : '')
                  }
                >
                  {option.label}
                </Combobox.Option>
              ))}
            </Combobox.Options>
          </Combobox>
          {!options.length && (
            <p role="status" className="m-0 px-2 py-1 text-2">
              {discovering
                ? 'Loading projects…'
                : 'No matching writable projects'}
            </p>
          )}
          {options.length > limit && (
            <button
              type="button"
              disabled={opening}
              className="rounded-md px-2 py-1 hover:bg-3"
              onClick={() => setLimit(limit + pageSize)}
            >
              Show more ({limit} of {options.length})
            </button>
          )}
          {status === 'failed' && (
            <p role="alert">Couldn’t open that project. Try again.</p>
          )}
          {opening && <p role="status">Opening project…</p>}
          <button
            type="button"
            disabled={opening}
            className="self-end rounded-md px-2 py-1 hover:bg-3"
            onClick={close}
          >
            Cancel
          </button>
        </Dialog.Panel>
      </div>
    </Dialog>
  )
}
