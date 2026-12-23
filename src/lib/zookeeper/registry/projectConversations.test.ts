import { expect, it, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectConversationOverviews } from '@src/lib/zookeeper/registry/projectConversations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

it('discards queued and late reads from the previous account even at the same path', async () => {
  const overviews = createProjectConversationOverviews()
  const stop = overviews.observe()
  const late = Promise.withResolvers<string>()
  const read = vi.fn(() => late.promise)
  const project = (id: string): HomeProjectEntry => ({
    id,
    name: id,
    source: 'remote',
    status: 'cloud-only',
    remoteProjectId: id,
    projectPath: '/cloud/' + id,
    readWriteAccess: true,
    readProjectSettings: read,
  })
  const scope = { environment: 'zoo.dev', files: testFileOperations }
  overviews.refresh({
    ...scope,
    account: 'first',
    projects: ['shared', 'two', 'three', 'four', 'five'].map(project),
  })
  expect(read).toHaveBeenCalledTimes(4)
  const id = crypto.randomUUID()
  overviews.refresh({
    ...scope,
    account: 'second',
    projects: [
      {
        ...project('shared'),
        readProjectSettings: async () => `[zookeeper."zoo.dev"]
conversation_ids = ["${id}"]`,
      },
    ],
  })
  await vi.waitFor(() => expect(overviews.discovering.value).toBe(false))
  expect(overviews.entries.value.get('/cloud/shared')).toEqual([id])
  late.resolve('title = "Old"')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(read).toHaveBeenCalledTimes(4)
  expect([...overviews.entries.value]).toEqual([['/cloud/shared', [id]]])
  stop()
})
