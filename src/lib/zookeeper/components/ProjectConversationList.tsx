import { useSignals } from '@preact/signals-react/runtime'
import { useProjectThumbnailUrl } from '@src/hooks/useProjectThumbnailUrl'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { isProjectThumbnailGenerating } from '@src/lib/projectThumbnailRevision'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { CustomIcon } from '@src/components/CustomIcon'
import { ProjectThumbnailProgress } from '@src/components/ProjectThumbnailProgress'
import { useState } from 'react'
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
  pendingQuestion?: RailConversation
  conversations: readonly RailConversation[]
}

export type ConversationPreviewSource = 'thumbnail' | 'summary' | 'compose'

interface ProjectConversationListProps {
  rows: readonly ProjectConversationRow[]
  fileOperations: Pick<FileOperationsRegistryService, 'stat' | 'readFile'>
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
  compact,
  paneOpen,
  onOpenProject,
}: Omit<ProjectConversationListProps, 'rows'> & {
  row: ProjectConversationRow
}) {
  useSignals()
  const { project, path, pendingQuestion } = row
  const title = getHomeProjectDisplayName(project)
  const thumbnail = useProjectThumbnailUrl(
    project.thumbnail,
    path,
    fileOperations,
    project.source === 'remote' && project.remoteProjectId
      ? { id: project.remoteProjectId, watch: watchRemoteThumbnail }
      : undefined
  )
  const [expanded, setExpanded] = useState(false)
  const visiblePreview = row.conversations.find(
    (item) => item.key === previewKey
  )
  const initial = row.conversations.slice(0, 3)
  const shown = expanded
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
      className={`grid grid-cols-[minmax(0,1fr)_7rem] gap-2 border-b b-4 pl-2 pr-3 py-3 last:border-b-0 ${row.active ? 'bg-primary/10' : ''}`}
    >
      <div className="col-start-2 row-start-1 w-28">
        <h3 className="mb-2 truncate text-xs font-semibold" title={title}>
          {title}
        </h3>
        <div className="relative h-28">
          <button
            type="button"
            aria-label={`Open ${title}`}
            aria-current={row.active ? true : undefined}
            aria-pressed={row.active ? paneOpen : undefined}
            data-question-thumbnail={pendingQuestion ? '' : undefined}
            onMouseEnter={(event) => {
              if (pendingQuestion)
                onPreview(pendingQuestion, event.currentTarget, 'thumbnail')
              else onThumbnailEnter()
            }}
            onMouseLeave={() => {
              if (pendingQuestion) onQuestionLeave()
            }}
            onClick={() => onOpenProject(row)}
            className="relative h-28 w-28 overflow-hidden rounded-sm bg-3 focus-visible:outline focus-visible:outline-primary"
          >
            {thumbnail ? (
              <img
                src={thumbnail}
                alt={title}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="grid h-full w-full place-items-center text-2">
                <CustomIcon name="folder" className="h-9 w-9" />
              </span>
            )}
            {isWorking && (
              <span
                aria-label="In progress"
                className="pointer-events-none absolute inset-0 rounded-sm border-2 border-primary animate-pulse motion-reduce:animate-none"
              />
            )}
            {compact && row.conversations[0] && (
              <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-1 text-2">
                <ConversationStatusMark status={row.conversations[0].status} />
              </span>
            )}
          </button>
          {isProjectThumbnailGenerating(path) && <ProjectThumbnailProgress />}
        </div>
      </div>
      <div
        className={`col-start-1 row-start-1 min-w-0 ${compact ? 'invisible' : ''}`}
        aria-hidden={compact}
        inert={compact}
      >
        <div className="mb-1 flex h-5 items-center justify-end">
          <button
            type="button"
            aria-label={`New conversation in ${title}`}
            onClick={() => onNewConversation(row)}
            className="whitespace-nowrap rounded px-1 text-xs text-2 hover:bg-3"
          >
            + New
          </button>
        </div>
        {shown.map((conversation) => (
          <ConversationSummaryRow
            key={conversation.key}
            conversationKey={conversation.key}
            label={conversation.label}
            accessibleLabel={`${title}: ${conversation.label}, ${conversation.status}`}
            status={conversation.status}
            question={
              conversation.status === 'question'
                ? conversation.question
                : undefined
            }
            selected={selectedKey === conversation.key}
            previewing={previewKey === conversation.key}
            composing={composingKey === conversation.key}
            className="h-7 px-1"
            onSelect={() => onSelect(conversation)}
            onPreview={(anchor, force) =>
              onPreview(conversation, anchor, force ? 'compose' : 'summary')
            }
            onLeave={onQuestionLeave}
            onCancel={() => onCancel(conversation)}
            onResume={() => onResume(conversation)}
          />
        ))}
        {row.conversations.length > 3 && (
          <button
            type="button"
            aria-label={
              expanded ? 'Show fewer conversations' : 'Show more conversations'
            }
            onClick={() => setExpanded(!expanded)}
            className="px-1 py-1 text-xs text-primary hover:underline"
          >
            {expanded ? 'Show fewer' : 'Show more'}
          </button>
        )}
      </div>
    </div>
  )
}

export function ProjectConversationList({
  rows,
  ...rowProps
}: ProjectConversationListProps) {
  return (
    <div className="h-full overflow-y-auto">
      {rows.map((row) => (
        <ProjectRow key={row.project.id} row={row} {...rowProps} />
      ))}
    </div>
  )
}
