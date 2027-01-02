import { ActivityList } from '@src/lib/activity/ActivityList'
import { useSignals } from '@preact/signals-react/runtime'
import { useApp } from '@src/lib/boot'
import {
  replyActivitiesFacet,
  type ReplyContext,
} from '@src/lib/zookeeper/next/registry/contract'
export function ReplyResults(props: ReplyContext) {
  useSignals()
  const interpret = useApp().registry.observe(replyActivitiesFacet).value
  return (
    <div className="space-y-2">
      <ActivityList items={interpret(props)} />
    </div>
  )
}
