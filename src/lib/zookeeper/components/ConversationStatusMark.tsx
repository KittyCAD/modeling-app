import { CustomIcon } from '@src/components/CustomIcon'
import type { ConversationStatus } from '@src/lib/zookeeper/conversationStatus'

export function ConversationStatusMark({
  status,
}: {
  status: ConversationStatus | 'unknown'
}) {
  if (status === 'complete') {
    return <CustomIcon name="checkmark" className="h-4 w-4" />
  }
  if (status === 'working') {
    return (
      <span className="h-2 w-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
    )
  }
  if (status === 'question') return <span className="font-semibold">?</span>
  if (status === 'error' || status === 'interrupted') {
    return <span className="font-semibold">!</span>
  }
  return <span className="h-2 w-2 rounded-full border border-current" />
}
