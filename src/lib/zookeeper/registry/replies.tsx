import {
  ReplyActivity,
  type ActivityStep,
} from '@src/lib/zookeeper/components/ReplyActivity'
import { reasoning } from '@src/lib/zookeeper/reasoning'
import { Explanation } from '@src/lib/zookeeper/components/ReplyDetail'
import type { MlCopilotFile } from '@kittycad/lib'
import { isImageMimetype } from '@src/lib/mimeTypes'
import { Download } from '@src/lib/zookeeper/components/Download'
import { contribute } from 'plankton'
import {
  activityType,
  type ActivityItem,
} from '@src/lib/activity/registry/contract'
import {
  replyActivitiesFacet,
  replyInterpretersFacet,
  type ReplyContext,
} from '@src/lib/zookeeper/next/registry/contract'

const explanation = activityType('chat.explanation', Explanation)
const notice = activityType('chat.warning', ({ text }: { text: string }) => (
  <p className="rounded-md bg-3 p-2">{text}</p>
))
const progress = activityType('chat.tools', ReplyActivity)
const attachment = activityType('chat.download', Download)

export function toolActivities(
  {
    results,
    running,
    seconds,
    downloads,
  }: Pick<ReplyContext, 'results' | 'running' | 'seconds'> &
    Partial<Pick<ReplyContext, 'downloads'>>,
  claimed?: ReadonlySet<MlCopilotFile>
) {
  const handled: MlCopilotFile[] = []
  const items: ActivityItem[] = []
  const steps = new Map<string, ActivityStep>()
  let latest: ActivityStep | undefined
  function record(key: string, step: ActivityStep) {
    // Concurrent tools can finish out of order. Keep the timeline in start
    // order while the live caption follows the most recent update.
    latest = step
    steps.set(key, step)
  }
  for (const frame of results) {
    if ('files' in frame && downloads) {
      for (const file of frame.files.files) {
        if (!isImageMimetype(file.mimetype) || claimed?.has(file)) continue
        record('image:' + handled.length, {
          kind: 'image',
          file,
          downloads,
          text: file.name,
        })
        handled.push(file)
      }
      continue
    }
    if ('detail' in frame) {
      if (frame.detail.kind === 'progress') {
        record('note:' + steps.size, {
          kind: frame.detail.format === 'markdown' ? 'markdown' : 'commentary',
          text: frame.detail.body,
        })
        continue
      }
      items.push(
        explanation(String(items.length), frame.detail.label, {
          detail: frame.detail,
        })
      )
      continue
    }
    if (!('activity' in frame)) continue
    const event = frame.activity
    if (event.kind === 'warning')
      items.push(notice(String(items.length), event.text, { text: event.text }))
    else if (event.kind === 'commentary')
      record('comment:' + event.text, {
        kind: 'commentary',
        text: event.text,
      })
    else {
      record('tool:' + event.call_id, {
        kind: event.ok === false ? 'failed' : event.status,
        text: event.label || event.name.replaceAll('_', ' '),
      })
    }
  }
  if (latest || running) {
    const summary = latest
      ? latest.text +
        (latest.kind === 'image' ||
        latest.kind === 'commentary' ||
        latest.kind === 'markdown'
          ? ''
          : ' · ' + latest.kind)
      : 'Working…'
    items.unshift(
      progress('progress', summary, { steps, latest, running, seconds })
    )
  }
  return { items, handled }
}
export const replyContributions = [
  contribute(replyInterpretersFacet, () => reasoning),
  contribute(replyActivitiesFacet, () => ({
    timeline: toolActivities,
    download: (file, index, downloads) =>
      attachment(String(index), file.name, { file, downloads }),
  })),
]
