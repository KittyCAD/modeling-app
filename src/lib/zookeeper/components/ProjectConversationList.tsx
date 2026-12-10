import { useSignals } from '@preact/signals-react/runtime'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { CustomIcon } from '@src/components/CustomIcon'
import { ProjectThumbnailProgress } from '@src/components/ProjectThumbnailProgress'
import {
  type PropsWithChildren,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { ConversationSummaryRow } from '@src/lib/zookeeper/components/ConversationSummaryRow'

export interface RailConversation extends ProjectConversationSummary {
  key: string
  project: HomeProjectEntry
  projectPath: string
}

export interface ProjectConversationRow {
  project: HomeProjectEntry
  path: string
  active: boolean
  hasMoreHistory: boolean
  pendingQuestion?: RailConversation
  conversations: readonly RailConversation[]
}

export type ConversationPreviewSource = 'thumbnail' | 'summary' | 'compose'

interface ProjectConversationListProps {
  rows: readonly ProjectConversationRow[]
  fileOperations: Pick<FileOperationsRegistryService, 'readFile'>
  watchRemoteThumbnail: HomeProjectActionsService['watchRemoteThumbnail']
  selectedKey?: string
  previewKey?: string
  composingKey?: string
  onSelect: (conversation: RailConversation) => void
  onCancel: (conversation: RailConversation) => Error | undefined
  onResume: (conversation: RailConversation) => Promise<Error | undefined>
  onPreview: (
    conversation: RailConversation,
    anchor: HTMLElement,
    source: ConversationPreviewSource
  ) => void
  onQuestionLeave: () => void
  onThumbnailEnter: () => void
  onNewConversation: (row: ProjectConversationRow) => void
  onLoadMoreConversations: () => void
  loadingHistory: boolean
  compact: boolean
  paneOpen: boolean
  onOpenProject: (row: ProjectConversationRow) => void
}

function ProjectRow({
  row,
  fileOperations,
  watchRemoteThumbnail,
  selectedKey,
  previewKey,
  composingKey,
  onSelect,
  onCancel,
  onResume,
  onPreview,
  onQuestionLeave,
  onThumbnailEnter,
  onNewConversation,
  onLoadMoreConversations,
  loadingHistory,
  compact,
  paneOpen,
  onOpenProject,
}: Omit<ProjectConversationListProps, 'rows'> & {
  row: ProjectConversationRow
}) {
  useSignals()
  const { project, path, pendingQuestion } = row
  const title = getHomeProjectDisplayName(project)
  const hasConversations = row.conversations.length > 0
  const hasConversationList = hasConversations || row.hasMoreHistory
  const emphasizeNewChat = !hasConversations && !(row.active && paneOpen)
  const newChatLabel = `New chat in ${title}`
  const thumbnail = useProjectThumbnailUrl(
    hasConversations ? project.thumbnail : undefined,
    hasConversations ? path : undefined,
    fileOperations,
    hasConversations && project.source === 'remote' && project.remoteProjectId
      ? { id: project.remoteProjectId, watch: watchRemoteThumbnail }
      : undefined
  )
  const [showAll, setShowAll] = useState(false)
  const conversationList = useRef<HTMLDivElement>(null)
  const hasHiddenRows = !showAll && row.conversations.length > 3
  const hasMore = hasHiddenRows || row.hasMoreHistory
  const waitingForPage = !hasHiddenRows && loadingHistory
  const rowHeight =
    !compact && hasMore
      ? 'grid-rows-[1.25rem_6rem]'
      : 'grid-rows-[1.25rem_4.5rem]'
  useLayoutEffect(() => {
    if (!showAll) return
    conversationList.current
      ?.querySelectorAll<HTMLButtonElement>('[data-conversation-key]')[3]
      ?.focus({ preventScroll: true })
  }, [showAll])
  const visiblePreview = row.conversations.find(
    (item) => item.key === previewKey
  )
  const initial = row.conversations.slice(0, 3)
  const shown = showAll
    ? row.conversations
    : visiblePreview && !initial.includes(visiblePreview)
      ? [...initial.slice(0, 2), visiblePreview]
      : initial
  const isWorking = row.conversations.some(
    (conversation) => conversation.status === 'working'
  )
  return (
    <div
      role="group"
      aria-label={`${title} conversations`}
      data-testid={row.active ? 'zookeeper-active-project' : undefined}
      className={`grid grid-cols-[minmax(0,1fr)_4.5rem] ${rowHeight} gap-y-1 border-b b-4 px-1.5 py-2 last:border-transparent ${compact ? '' : 'gap-x-2'} ${row.active ? 'bg-primary/10' : ''}`}
    >
      <h3
        className="col-start-2 row-start-1 h-4 self-center truncate text-xs font-semibold leading-4"
        title={title}
      >
        {title}
      </h3>
      {!compact && hasConversations && (
        <button
          type="button"
          aria-label={newChatLabel}
          onClick={() => onNewConversation(row)}
          className="col-start-1 row-start-1 m-0 h-5 justify-self-start whitespace-nowrap rounded border b-4 bg-white px-1.5 py-0 text-[11px] font-medium leading-4 text-black hover:bg-white/90 focus-visible:outline focus-visible:outline-primary"
        >
          New chat
        </button>
      )}
      <div className="relative col-start-2 row-start-2 aspect-square self-start rounded-md">
        <button
          type="button"
          aria-label={hasConversations ? `Open ${title}` : newChatLabel}
          aria-current={row.active ? true : undefined}
          aria-pressed={row.active ? paneOpen : undefined}
          onMouseEnter={(event) => {
            if (pendingQuestion)
              onPreview(pendingQuestion, event.currentTarget, 'thumbnail')
            else if (hasConversationList) onThumbnailEnter()
          }}
          onFocus={hasConversationList ? onThumbnailEnter : undefined}
          onMouseLeave={() => {
            if (pendingQuestion) onQuestionLeave()
          }}
          onClick={() => onOpenProject(row)}
          className={`relative m-0 block aspect-square w-full overflow-hidden rounded-md border-2 border-transparent p-0 aria-[current=true]:border-primary focus-visible:outline focus-visible:outline-primary ${emphasizeNewChat ? 'bg-ml-green text-black hover:bg-ml-green/90' : 'bg-3'}`}
        >
          {!hasConversations ? (
            <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs font-medium">
              <CustomIcon
                name="sparkles"
                aria-hidden="true"
                className="size-6"
              />
              New chat
            </span>
          ) : thumbnail ? (
            <img
              src={thumbnail}
              alt={title}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="grid h-full w-full place-items-center text-2">
              <CustomIcon name="folder" className="size-7" />
            </span>
          )}
          {isWorking && (
            <span
              aria-label="In progress"
              className="pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-inset ring-primary animate-pulse motion-reduce:animate-none"
            />
          )}
          {compact && row.conversations[0] && (
            <span className="absolute right-0.5 top-0.5 grid size-4 place-items-center rounded-full bg-1 text-2">
              <ConversationStatusMark
                status={row.conversations[0].status}
                queuedPromptCount={row.conversations[0].queuedPromptCount}
              />
            </span>
          )}
        </button>
        {hasConversations && <ProjectThumbnailProgress path={path} />}
      </div>
      <div
        ref={conversationList}
        className={`col-start-1 row-start-2 min-w-0 overflow-x-hidden ${hasMore ? 'overflow-y-scroll' : 'overflow-y-auto'} ${compact ? 'invisible' : ''}`}
        aria-hidden={compact}
        inert={compact}
      >
        {shown.map((conversation) => (
          <ConversationSummaryRow
            key={conversation.key}
            conversationKey={conversation.key}
            label={conversation.label}
            summaryLoading={conversation.summaryLoading}
            accessibleLabel={`${title}: ${conversation.label}, ${conversation.status}`}
            status={conversation.status}
            queuedPromptCount={conversation.queuedPromptCount}
            question={
              conversation.status === 'question'
                ? conversation.question
                : undefined
            }
            selected={selectedKey === conversation.key}
            previewing={previewKey === conversation.key}
            composing={composingKey === conversation.key}
            wrapLabel
            className="h-6 px-0.5 text-[11px]"
            onSelect={() => onSelect(conversation)}
            onPreview={(anchor, force) =>
              onPreview(conversation, anchor, force ? 'compose' : 'summary')
            }
            onLeave={onQuestionLeave}
            onCancel={() => onCancel(conversation)}
            onResume={() => onResume(conversation)}
          />
        ))}
        {hasMore && (
          <button
            type="button"
            aria-label={`More conversations in ${title}`}
            aria-disabled={waitingForPage}
            aria-busy={waitingForPage}
            onClick={() => {
              if (waitingForPage) return
              setShowAll(true)
              if (!hasHiddenRows) onLoadMoreConversations()
            }}
            className="m-0 h-6 px-1 py-0 text-xs text-primary hover:underline aria-disabled:opacity-50"
          >
            More
          </button>
        )}
      </div>
    </div>
  )
}

export function ProjectConversationList({
  rows,
  children,
  ...rowProps
}: PropsWithChildren<ProjectConversationListProps>) {
  return (
    <div className="scrollbar-hide h-full overflow-x-hidden overflow-y-auto">
      {rows.map((row) => (
        <ProjectRow key={row.path} row={row} {...rowProps} />
      ))}
      {children}
    </div>
  )
}
