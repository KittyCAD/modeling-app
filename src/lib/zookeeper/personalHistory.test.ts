import { expect, it, vi } from 'vitest'
import { personalHistory } from '@src/lib/zookeeper/personalHistory'

function directory() {
  const files = new Map<string, string>()
  return {
    files,
    async read(name: string) {
      return files.get(name)
    },
    async write(name: string, data: string) {
      files.set(name, data)
    },
    remove: vi.fn(),
    list: vi.fn(),
  }
}

it('keeps simultaneous turns from different controllers and reads older project links once', async () => {
  const storage = directory()
  const first = personalHistory(storage, async () => ['existing', 'abc'])
  const second = personalHistory(storage, async () => [])
  const turns = [{ prompt: 'Make a bracket', answer: 'Done' }]
  await Promise.all([
    first.saveTranscript?.('project', 'abc', turns),
    first.saveProjectConversationId({
      projectId: 'project',
      conversationId: 'abc',
    }),
    second.saveProjectConversationId({
      projectId: 'project',
      conversationId: 'def',
    }),
  ])
  expect(await first.readHistory('project')).toEqual(['existing', 'abc', 'def'])
  expect(JSON.parse(storage.files.get('project.json')!)).toEqual({
    version: 1,
    conversations: [
      { id: 'abc', turns },
      { id: 'def', turns: [] },
    ],
  })
  expect(await second.readHistory('another')).toEqual([])
})

it.each(['bad JSON', '{"version":2,"conversations":[]}'])(
  'leaves unsupported history untouched (%s)',
  async (json) => {
    const storage = directory()
    storage.files.set('project.json', json)
    const store = personalHistory(storage, async () => [])
    await expect(
      store.saveProjectConversationId({
        projectId: 'project',
        conversationId: 'abc',
      })
    ).rejects.toBeDefined()
    expect(storage.files.get('project.json')).toBe(json)
  }
)
