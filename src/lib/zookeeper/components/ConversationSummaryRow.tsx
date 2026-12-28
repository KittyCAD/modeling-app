import { useComposerDraft } from '@src/lib/zookeeper/components/composerDraft'
import { CustomIcon } from '@src/components/CustomIcon'
import { reportRejection } from '@src/lib/trap'
import { ConversationStatusMark } from '@src/lib/zookeeper/components/ConversationStatusMark'
import type { ConversationStatus } from '@src/lib/zookeeper/conversationStatus'
import { useRef, useState } from 'react'

/** Shared summary controls for Home and the modeling project column. */
export function ConversationSummaryRow({
  label,
  summaryLoading,
  accessibleLabel,
  status,
  queuedPromptCount,
  question,
  selected,
  previewing,
  composing,
  conversationKey,
  wrapLabel = false,
  workingActions,
  className = '',
  onSelect,
  onPreview,
  onLeave,
  onCancel,
  onResume,
}: {
  label: string
  summaryLoading?: boolean
  accessibleLabel: string
  status: ConversationStatus | 'unknown'
  queuedPromptCount?: number
  question?: string
  selected?: boolean
  previewing?: boolean
  composing?: boolean
  conversationKey?: string
  wrapLabel?: boolean
  workingActions?: { queueLabel: string; cancelLabel: string }
  className?: string
  onSelect: () => void
  onPreview: (anchor: HTMLButtonElement, force?: boolean) => void
  onLeave?: () => void
  onCancel: () => Error | undefined
  onResume: () => Promise<Error | undefined>
}) {
  const { text, attachments } = useComposerDraft(conversationKey)
  const summary = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState<string>()
  const interrupted = status === 'interrupted'
  const visibleWorkingActions =
    status === 'working' ? workingActions : undefined
  const replyIcon = visibleWorkingActions ? 'plus' : 'sketch'
  const preview = (force = false) => {
    const anchor = summary.current
    if (anchor) onPreview(anchor, force)
  }
  return (
    <>
      <div
        className={`group/summary relative flex w-full min-w-0 items-center rounded text-xs hover:bg-3 ${selected ? 'bg-primary/10 text-primary' : 'text-2'} ${previewing ? 'rounded-r-none' : ''} ${className}`}
        onMouseEnter={() => {
          if (question) preview()
        }}
        onMouseLeave={onLeave}
        onFocus={() => {
          if (question) preview()
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) onLeave?.()
        }}
      >
        <button
          type="button"
          ref={summary}
          data-conversation-key={conversationKey}
          data-testid="zookeeper-conversation-row"
          aria-label={accessibleLabel}
          aria-busy={summaryLoading || undefined}
          aria-pressed={selected}
          onClick={onSelect}
          className={`m-0 flex min-w-0 flex-1 items-center gap-1.5 self-stretch border-none bg-transparent pl-0 py-0 text-left hover:bg-transparent focus-visible:outline focus-visible:outline-primary aria-busy:pr-0 ${status === 'working' ? 'pr-10' : 'pr-5'}`}
        >
          <span className="grid h-4 w-4 shrink-0 place-items-center">
            <ConversationStatusMark
              status={status}
              queuedPromptCount={queuedPromptCount}
            />
          </span>
          {(text || attachments.length > 0) && (
            <span role="img" aria-label="Unsent draft" title="Unsent draft">
              <CustomIcon name="sketch" className="size-3" />
            </span>
          )}
          {summaryLoading ? (
            <span
              aria-hidden="true"
              // zds-performance-exception: activity-indicator -- Show a pending conversation summary while it loads; the returned summary replaces this placeholder immediately.
              className="animate-shimmer h-3 w-full rounded-md bg-4/25 motion-reduce:animate-none"
            />
          ) : (
            <span
              className={
                wrapLabel ? 'line-clamp-2 min-w-0 leading-3' : 'truncate'
              }
              title={label}
            >
              {label}
            </span>
          )}
        </button>
        <div
          className={`absolute right-1 top-1/2 -translate-y-1/2 flex items-center ${visibleWorkingActions ? '' : 'invisible group-hover/summary:visible group-focus-within/summary:visible'}`}
        >
          <button
            type="button"
            hidden={composing && !interrupted && !visibleWorkingActions}
            aria-label={
              visibleWorkingActions?.queueLabel ??
              `${interrupted ? 'Resume' : 'Reply to'} ${label}`
            }
            title={
              visibleWorkingActions?.queueLabel ??
              (interrupted
                ? 'Resume interrupted request'
                : 'Reply to conversation')
            }
            onClick={() => {
              if (!interrupted) {
                preview(true)
                return
              }
              setError(undefined)
              void onResume()
                .then((failure) => setError(failure?.message))
                .catch(reportRejection)
            }}
            className="m-0 rounded border-none bg-transparent p-0.5 text-inherit hover:bg-primary/10 hover:text-primary focus-visible:outline focus-visible:outline-primary"
          >
            <CustomIcon
              name={interrupted ? 'play' : replyIcon}
              aria-hidden="true"
              className="h-4 w-4"
            />
          </button>
          {status === 'working' && (
            <button
              type="button"
              aria-label={
                visibleWorkingActions?.cancelLabel ?? `Cancel ${label}`
              }
              title="Cancel running response"
              onClick={() => setError(onCancel()?.message)}
              className="m-0 rounded border-none bg-transparent p-0.5 text-inherit hover:bg-primary/10 hover:text-primary focus-visible:outline focus-visible:outline-primary"
            >
              <CustomIcon name="close" aria-hidden="true" className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="px-1 text-xs text-2">
          {error}
        </p>
      )}
    </>
  )
}
