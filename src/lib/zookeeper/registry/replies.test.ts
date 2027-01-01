import { expect, it } from 'vitest'
import {
  replyActivities,
  type ReplyContext,
  type ReplyContribution,
} from '@src/lib/zookeeper/next/registry/contract'
import { toolActivities } from '@src/lib/zookeeper/registry/replies'
import { replyFact } from '@src/lib/zookeeper/replyFacts'
it('collapses tool updates and keeps warnings visible', () => {
  const tool = { kind: 'tool', name: 'build', call_id: '1' }
  const results = [
    { activity: { ...tool, status: 'started' } },
    { activity: { kind: 'warning', text: 'check dimensions' } },
    { activity: { ...tool, status: 'completed' } },
  ]
    .map((frame) => replyFact(frame))
    .filter((f) => f !== undefined)
  expect(toolActivities({ results }).items.map((i) => i.summary)).toEqual([
    'build · completed',
    'check dimensions',
  ])
})
it('restores a download when the specialized viewer is removed', () => {
  const file = { name: 'part', data: [1], mimetype: 'application/octet-stream' }
  const context = {
    results: [{ files: { files: [file] } }],
  } as unknown as ReplyContext
  const downloads: ReplyContribution = {
    download: (entry) => ({
      summary: entry.name,
      id: 'file',
      present: () => null,
    }),
  }
  expect(
    replyActivities([
      downloads,
      { interpret: () => ({ items: [], handled: [file] }) },
    ])(context)
  ).toEqual([])
  expect(replyActivities([downloads])(context)[0].summary).toBe('part')
})

it('keeps compact receipt metadata without retaining unrelated frame data', () => {
  const activity = {
    kind: 'tool',
    name: 'save_analysis',
    call_id: 't',
    status: 'completed',
    analysis_report_path: 'analysis/report.md',
  }
  const frame = {
    activity: { ...activity, outputs: { file: 'secret' } },
    current_files: { file: 'secret' },
  }
  expect(JSON.parse(JSON.stringify(replyFact(frame)))).toEqual({ activity })
  expect(
    replyFact({ tool_output: { result: { outputs: { file: 'secret' } } } })
  ).toBeUndefined()
})
