import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import type { KclManager } from '@src/lang/KclManager'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { reportRejection } from '@src/lib/trap'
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
import { useEffect, useId, useRef, useState } from 'react'

const statusLabels: Partial<Record<ConversationStatus | 'unknown', string>> = {
  working: 'Working...',
  question: 'Question',
  interrupted: 'Interrupted',
}

export function HomeProjectConversations({
  project,
  service,
  editor,
  onOpen,
  onStart,
  disabled,
}: {
  project: HomeProjectEntry
  service: ZookeeperHomeService
  editor: KclManager
  onOpen: (conversationId: string) => void
  onStart?: (prompt: string) => void
  disabled: boolean
}) {
  useSignals()
  const [task, setTask] = useState('')
  const [nextTask, setNextTask] = useState<{ id: string; updatedAt: number }>()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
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
  const isNextTask =
    nextTask?.id === item?.id &&
    nextTask !== undefined &&
    nextTask.updatedAt === item?.updatedAt
  useEffect(() => {
    if (isNextTask) input.current?.focus()
  }, [isNextTask])
  const canSubmit = !disabled && !submitting && Boolean(task.trim())
  return (
    <>
      {item && rowLabel ? (
        <div className="px-2 pb-2 text-xs text-2">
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
              service.runConversationAction(project, item.id, editor, {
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
      ) : item?.status === 'complete' && !isNextTask ? (
        <div className="flex min-h-9 items-center justify-between gap-2 px-2 pb-2 text-xs text-2">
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
          {onStart && (
            <button
              type="button"
              className="m-0 px-2 py-0.5"
              aria-label={`Next task for ${projectName}`}
              disabled={disabled}
              onClick={() => {
                setError(undefined)
                setNextTask({ id: item.id, updatedAt: item.updatedAt })
              }}
            >
              Next
            </button>
          )}
        </div>
      ) : onStart ? (
        <form
          className="flex flex-wrap gap-1 border-t b-4 p-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (!canSubmit) return
            const prompt = task.trim()
            if (!item) {
              onStart(prompt)
              return
            }
            setSubmitting(true)
            setError(undefined)
            void service
              .runConversationAction(project, item.id, editor, {
                type: 'prompt',
                prompt,
              })
              .then((failure) => {
                if (failure) setError(failure.message)
                else {
                  setTask('')
                  setNextTask(undefined)
                }
              })
              .catch(reportRejection)
              .finally(() => setSubmitting(false))
          }}
        >
          <input
            ref={input}
            aria-label={`Task for ${projectName}`}
            placeholder="Task"
            className="min-w-0 flex-1 rounded border b-4 bg-1 px-2 text-xs"
            value={task}
            disabled={disabled || submitting}
            onChange={(event) => setTask(event.target.value)}
          />
          <button
            type="submit"
            aria-label={`Send prompt to ${projectName}`}
            className="m-0 p-1"
            disabled={!canSubmit}
          >
            <CustomIcon name="arrowRight" className="h-4 w-4" />
          </button>
          {error && (
            <p role="alert" className="w-full text-xs text-2">
              {error}
            </p>
          )}
        </form>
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
            service.runConversationAction(project, previewed.id, editor, {
              type: 'prompt',
              prompt,
            })
          }
        />
      )}
    </>
  )
}
