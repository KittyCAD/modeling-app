import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import Tooltip from '@src/components/Tooltip'
import type { ZookeeperSessionEditor } from '@src/lib/zookeeper/editorCapabilities'
import { getHomeProjectDisplayName } from '@src/lib/homeProjects'
import { reportRejection } from '@src/lib/trap'
import {
  ConversationQuestionPreview,
  useConversationPreview,
} from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import { ConversationSummaryRow } from '@src/lib/zookeeper/components/ConversationSummaryRow'
import { submitPromptOnEnter } from '@src/lib/zookeeper/components/promptKeyboard'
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

const taskRowClass = 'flex h-11 items-center gap-1 border-t px-2'

export function HomeProjectConversations({
  project,
  service,
  getEditor,
  onOpen,
  onStart,
  disabled,
}: {
  project: HomeProjectEntry
  service: ZookeeperHomeService
  getEditor: () => ZookeeperSessionEditor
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
  const previewLoading =
    !isNextTask &&
    !task &&
    !submitting &&
    !error &&
    (item?.summaryLoading || service.isPreviewLoading(project))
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
      ) : item?.status === 'complete' && !isNextTask ? (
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
      ) : onStart && previewLoading ? (
        <div
          role="status"
          aria-label={`Loading task for ${projectName}`}
          className={`${taskRowClass} b-4`}
        >
          <span
            aria-hidden="true"
            // zds-performance-exception: activity-indicator -- Show that the next task preview is loading; its content is rendered as soon as the request completes.
            className="animate-shimmer h-5 w-full rounded-md bg-4/25 motion-reduce:animate-none"
          />
        </div>
      ) : onStart ? (
        <form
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
              .runConversationAction(project, item.id, getEditor, {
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
          <div className={`${taskRowClass} b-4`}>
            <input
              ref={input}
              aria-label={`Prompt for ${projectName}`}
              placeholder="Prompt"
              enterKeyHint="send"
              className="min-w-0 flex-1 self-stretch my-2 rounded border b-4 bg-1 px-2 text-xs"
              value={task}
              disabled={disabled || submitting}
              onChange={(event) => setTask(event.target.value)}
              onKeyDown={(event) =>
                submitPromptOnEnter(event, () =>
                  event.currentTarget.form?.requestSubmit()
                )
              }
            />
            <button
              type="submit"
              aria-label={`Send prompt to ${projectName}`}
              className="m-0 p-1"
              disabled={!canSubmit}
            >
              <CustomIcon name="arrowRight" className="h-4 w-4" />
            </button>
          </div>
          {error && (
            <p role="alert" className="px-2 pb-2 text-xs text-2">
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
