import type { ReactNode } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import type { ConversationStatus } from '@src/lib/zookeeper/conversationStatus'

export function ConversationStatusMark({
  status,
  queuedPromptCount = 0,
  workingIndicator,
}: {
  status: ConversationStatus | 'unknown'
  queuedPromptCount?: number
  workingIndicator?: ReactNode
}) {
  if (status === 'complete') {
    return <CustomIcon name="checkmark" className="h-4 w-4" />
  }
  if (status === 'working') {
    return (
      <span className="relative grid size-4 place-items-center">
        {workingIndicator ?? (
          <span
            // zds-performance-exception: activity-indicator -- Mark an active conversation until its status changes.
            className="size-2 app-motion:animate-pulse rounded-full bg-primary"
          />
        )}
        {queuedPromptCount > 0 && (
          <span
            role="status"
            aria-label={`${queuedPromptCount} queued ${queuedPromptCount === 1 ? 'task' : 'tasks'}`}
            className="absolute -right-1 -top-0.5 min-w-3 rounded-full bg-1 px-0.5 text-center text-[9px] font-semibold leading-3 text-primary ring-1 ring-primary"
          >
            {queuedPromptCount}
          </span>
        )}
      </span>
    )
  }
  if (status === 'question') return <span className="font-semibold">?</span>
  if (status === 'error' || status === 'interrupted') {
    return <span className="font-semibold">!</span>
  }
  return <span className="h-2 w-2 rounded-full border border-current" />
}
