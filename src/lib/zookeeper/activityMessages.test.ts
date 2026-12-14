import type { MlCopilotServerMessage } from '@kittycad/lib'
import {
  collectActivityItems,
  parseZookeeperActivity,
  type ZookeeperActivity,
} from '@src/lib/zookeeper/activityMessages'
import { describe, expect, test } from 'vitest'

describe('Zookeeper activity messages', () => {
  test('merges native tool updates and omits wire-only fields', () => {
    const activities = [
      { kind: 'commentary', text: 'Checking the project.' },
      {
        kind: 'tool',
        call_id: 'call-1',
        name: 'read_project_file',
        status: 'started',
        label: 'Read main.kcl',
        arguments: '{"path":"main.kcl"}',
      },
      { kind: 'commentary', text: 'The file exists.' },
      {
        kind: 'tool',
        call_id: 'call-1',
        name: 'read_project_file',
        status: 'completed',
        output: 'File contents',
        ok: true,
      },
      { kind: 'warning', text: 'One attachment was ignored.' },
    ] satisfies (ZookeeperActivity & { arguments?: string; output?: string })[]
    const items = collectActivityItems(
      activities.map((activity) => ({ activity }))
    )

    expect(items).toEqual([
      { kind: 'commentary', text: 'Checking the project.' },
      {
        kind: 'tool',
        call_id: 'call-1',
        name: 'read_project_file',
        status: 'completed',
        label: 'Read main.kcl',
        ok: true,
      },
      { kind: 'commentary', text: 'The file exists.' },
      { kind: 'warning', text: 'One attachment was ignored.' },
    ])
  })

  test('leaves malformed activity and ordinary reasoning unparsed', () => {
    const malformed: MlCopilotServerMessage = {
      activity: { kind: 'commentary', text: false },
    }
    const legacy: MlCopilotServerMessage = {
      reasoning: { type: 'markdown', content: 'Thinking through the model.' },
    }

    expect(parseZookeeperActivity(malformed)).toBeUndefined()
    expect(parseZookeeperActivity(legacy)).toBeUndefined()
    expect(collectActivityItems([malformed, legacy])).toEqual([
      { kind: 'legacy', message: malformed },
      { kind: 'legacy', message: legacy },
    ])
  })
})
