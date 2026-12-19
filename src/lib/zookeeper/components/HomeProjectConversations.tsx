import { useSignals } from '@preact/signals-react/runtime'

import Tooltip from '@src/components/Tooltip'
import type { ZookeeperSessionEditor } from '@src/lib/zookeeper/editorCapabilities'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'

import {
  ConversationQuestionPreview,
  useConversationPreview,
} from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { ConversationSummaryRow } from '@src/lib/zookeeper/components/ConversationSummaryRow'
import type { ConversationStatus } from '@src/lib/zookeeper/conversationStatus'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { conversationProjectPath } from '@src/lib/zookeeper/registry/projectConversations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import { useEffect, useId } from 'react'

const statusLabels: Partial<Record<ConversationStatus | 'unknown', string>> = {
  working: 'Working...',
  question: 'Question',
  interrupted: 'Interrupted',
}

const taskRowClass = 'flex h-11 items-center gap-1 border-t px-2'

export function HomeProjectConversations({
  project,
  service,
  getEditor,
  onOpen,
}: {
  project: HomeProjectEntry
  service: ZookeeperHomeService
  getEditor: () => ZookeeperSessionEditor
  onOpen: (conversationId: string) => void
}) {
  useSignals()
  const promptTooltipId = useId()
  const projectId = project.id
  const projectName = getHomeProjectDisplayName(project)
  const projectPath = conversationProjectPath(project)
  useEffect(() => {
    if (projectPath) return service.watchProject(projectPath)
  }, [projectPath, service])
  const { preview, setPreview, keep, close, dismiss } = useConversationPreview<{
    projectId: string
    id: string
    anchor: HTMLButtonElement
    forced: boolean
  }>()
  const previewConversation = (
    id: string,
    anchor: HTMLButtonElement,
    forced = false
  ) => {
    keep()
    if (
      !forced &&
      preview?.projectId === projectId &&
      preview.id === id &&
      preview.forced
    )
      return
    setPreview({ projectId, id, anchor, forced })
  }
  const conversations = service.conversationsFor(project)
  const activePreview = preview?.projectId === projectId ? preview : undefined
  const previewed = conversations.find(
    (item) =>
      item.id === activePreview?.id &&
      (activePreview.forced ||
        (item.question && (item.status === 'question' || item.preparing)))
  )
  const item = previewed ?? conversations[0]
  const statusLabel = item && statusLabels[item.status]
  const rowLabel = statusLabel ?? (previewed ? 'Task' : undefined)
  return (
    <>
      {item && rowLabel ? (
        <div className="grid min-h-11 content-center border-t border-transparent px-2 text-xs text-2">
          <ConversationSummaryRow
            key={item.id}
            label={rowLabel}
            accessibleLabel={`${rowLabel} for ${projectName}`}
            status={item.status}
            queuedPromptCount={item.queuedPromptCount}
            question={item.status === 'question' ? item.question : undefined}
            previewing={!!previewed}
            composing={activePreview?.forced && !!previewed}
            workingActions={{
              queueLabel: `Queue a task for ${projectName}`,
              cancelLabel: `Cancel task for ${projectName}`,
            }}
            className="min-h-7 px-1 py-0.5"
            onSelect={() => onOpen(item.id)}
            onResume={() =>
              service.runConversationAction(project, item.id, getEditor, {
                type: 'resume',
              })
            }
            onPreview={(anchor, force) =>
              previewConversation(item.id, anchor, force)
            }
            onLeave={activePreview?.forced && previewed ? undefined : close}
            onCancel={() => service.cancelConversation(project, item.id)}
          />
        </div>
      ) : item?.status === 'complete' ? (
        <div
          className={`${taskRowClass} justify-between border-transparent text-xs text-2`}
        >
          <button
            type="button"
            className="m-0 flex items-center gap-1.5 rounded border-none bg-transparent px-1 py-0.5 text-left hover:bg-3"
            aria-label={`Done for ${projectName}`}
            aria-describedby={promptTooltipId}
            onClick={() => onOpen(item.id)}
          >
            <ConversationStatusMark status="complete" />
            Done
            <Tooltip
              id={promptTooltipId}
              position="top-left"
              contentClassName="max-w-72 whitespace-normal break-words text-left"
            >
              {item.label}
            </Tooltip>
          </button>
        </div>
      ) : item?.summaryLoading || service.isPreviewLoading(project) ? (
        <div
          role="status"
          aria-label={`Loading task for ${projectName}`}
          className={`${taskRowClass} b-4`}
        >
          <span
            aria-hidden="true"
            className="animate-shimmer h-5 w-full rounded-md bg-4/25 motion-reduce:animate-none"
          />
        </div>
      ) : null}
      {activePreview && previewed && (
        <ConversationQuestionPreview
          key={previewed.id}
          projectName={projectName}
          question={activePreview.forced ? undefined : previewed.question}
          anchor={activePreview.anchor}
          onOpen={keep}
          onClose={close}
          onDismiss={dismiss}
          onReply={(prompt) =>
            service.runConversationAction(project, previewed.id, getEditor, {
              type: 'prompt',
              prompt,
            })
          }
        />
      )}
    </>
  )
}
