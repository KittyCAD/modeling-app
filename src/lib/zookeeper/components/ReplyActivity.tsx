import { useState } from 'react'
import { ActionButton } from '@src/components/ActionButton'
import { Markdown } from '@src/lib/zookeeper/components/ReplyDetail'

import type { MlCopilotFile } from '@kittycad/lib'
import type { ReplyContext } from '@src/lib/zookeeper/next/registry/contract'
import { Download } from '@src/lib/zookeeper/components/Download'

export type ActivityStep =
  | {
      kind: 'image'
      text: string
      file: MlCopilotFile
      downloads: ReplyContext['downloads']
    }
  | {
      text: string
      kind: 'commentary' | 'markdown' | 'started' | 'completed' | 'failed'
    }

/** A turn owns one disclosure even as more tool calls arrive. Only mount
 * the full log and parse Markdown when the reader asks for it. */
export function ReplyActivity({
  steps,
  latest,
  running,
  seconds,
}: {
  steps: ReadonlyMap<string, ActivityStep>
  latest?: ActivityStep
  running?: boolean
  seconds?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const duration =
    seconds === undefined
      ? ''
      : seconds < 60
        ? seconds + 's'
        : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
  return (
    <div
      className={`rounded-xl bg-2 px-3 py-2 text-xs text-2 ${running ? 'zk-activity-card-running border !border-bg-2' : 'border-0'}`}
    >
      {running && !expanded && (
        <div role="status" className="pt-1 text-center">
          <div className="line-clamp-2 break-words">
            {latest?.text || 'Working…'}
          </div>
          <div className="zk-activity-pulse mt-2 h-1 rounded-full bg-3" />
        </div>
      )}
      {expanded && (
        <ol className="m-0 list-none space-y-2 px-1 py-2">
          {Array.from(steps, ([key, step]) => (
            <li key={key} className="flex items-baseline gap-2">
              <span aria-hidden className="w-3 shrink-0 text-center">
                {step.kind === 'completed'
                  ? '✓'
                  : step.kind === 'failed'
                    ? '!'
                    : '·'}
              </span>
              <div className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {step.kind === 'image' ? (
                  <Download
                    file={step.file}
                    downloads={step.downloads}
                    preview
                  />
                ) : step.kind === 'markdown' ? (
                  <Markdown text={step.text} />
                ) : (
                  step.text
                )}
                {step.kind === 'failed' && (
                  <strong className="text-destroy"> · Failed</strong>
                )}
                {step.kind === 'completed' && (
                  <span className="sr-only"> completed</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {steps.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="tabular-nums">
            {steps.size} {steps.size === 1 ? 'step' : 'steps'}
            {duration && ' · ' + duration}
          </span>
          <ActionButton
            Element="button"
            type="button"
            variant="ghost"
            size="sm"
            aria-label={expanded ? 'Hide activity' : 'View activity'}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            iconEnd={{ icon: expanded ? 'caretUp' : 'caretDown' }}
          >
            {expanded ? 'Hide activity' : 'View activity'}
          </ActionButton>
        </div>
      )}
    </div>
  )
}
