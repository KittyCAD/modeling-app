import { it, expect } from 'vitest'
import { promptActivity } from '@src/lib/zookeeper/promptActivity'
import { transcript } from '@src/lib/zookeeper/transcript'
it('persists labels under the originating conversation and request', async () => {
  let raw = ''
  const storage = {
    read: async () => raw,
    write: async (_: string, text: string) => {
      raw = text
    },
  }
  const first = promptActivity(storage)
  await Promise.all([
    first.record('a', '1', 'Opened Files'),
    first.record('a', '1', 'Opened Code'),
    first.record('b', '1', 'Opened Chat'),
  ])
  const restored = promptActivity(storage)
  await restored.load()
  expect(restored.lookup('a', '1')).toEqual(['Opened Files', 'Opened Code'])
  expect(restored.lookup('b', '1')).toEqual(['Opened Chat'])
  expect(restored.lookup('a', '2')).toBeUndefined()
})
it('restores visible context without retaining project snapshots or instruction files', () => {
  const file = { name: 'hello.txt', mimetype: 'text/plain', data: [65] }
  const frames = [
    {
      type: 'user',
      content: 'hello',
      current_files: { secret: [12] },
      correlation_id: 'abc',
      additional_files: [
        file,
        { ...file, metadata: { zds_instruction: 'APP_USAGE.md' } },
      ],
    },
    { info: { text: 'Manual edits detected since the last Zookeeper state.' } },
    {
      end_of_stream: {
        started_at: '2026-01-01T00:00:00Z',
        completed_at: '2026-01-01T00:00:13Z',
        whole_response: 'Done',
      },
    },
    { info: { text: 'Stopped' } },
  ]
  const history = transcript(() => {})
  history.receive(
    {
      replay: {
        messages: frames.map((x) =>
          new TextEncoder().encode(JSON.stringify(x))
        ),
      },
    },
    'a',
    true
  )
  const rows = history.messages.peek()
  expect(rows.at(0)).toMatchObject({ requestId: 'abc', attachments: [file] })
  expect(rows.at(0)).not.toHaveProperty('current_files')
  expect(rows.at(1)).toMatchObject({
    timing: { seconds: 13 },
    results: [{ activity: { kind: 'warning' } }],
  })
  expect(rows.at(2)).toMatchObject({ notice: 'info', text: 'Stopped' })
  expect(history.interrupted.peek()).toBeUndefined()
})

it('preserves previous activity when storage recovers after a failed read', async () => {
  let data = ''
  let offline = false
  const storage = {
    async read() {
      if (offline) throw new Error('Offline')
      return data
    },
    async write(_: string, text: string) {
      data = text
    },
  }
  await promptActivity(storage).record('a', '1', 'Opened Files')
  const activity = promptActivity(storage)
  offline = true
  await activity.load()
  await activity.record('a', '1', 'Opened Chat')
  offline = false
  await activity.record('a', '1', 'Opened Code')
  const reopened = promptActivity(storage)
  await reopened.load()
  expect(reopened.lookup('a', '1')).toEqual([
    'Opened Files',
    'Opened Chat',
    'Opened Code',
  ])
})
