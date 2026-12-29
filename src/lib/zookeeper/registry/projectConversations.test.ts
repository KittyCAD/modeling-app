import { effect } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectConversationOverviews } from '@src/lib/zookeeper/registry/projectConversations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

it('discards queued and late reads from the previous account even at the same path', async () => {
  const overviews = createProjectConversationOverviews()
  const stop = overviews.observe()
  const late = Promise.withResolvers<string>()
  const read = vi.fn(() => late.promise)
  const project = (id: string): ProjectCatalogEntry => ({
    id,
    name: id,
    source: 'remote',
    status: 'cloud-only',
    remoteProjectId: id,
    projectPath: '/cloud/' + id,
    readWriteAccess: true,
    readProjectSettings: async () => ({ contents: await read() }),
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
        readProjectSettings: async () => ({
          contents: `[zookeeper."zoo.dev"]
conversation_ids = ["${id}"]`,
        }),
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

function personalCache(initial?: string) {
  let text = initial
  return {
    read: vi.fn(async () => text),
    write: vi.fn(async (_name: string, contents: string) => {
      text = contents
    }),
  }
}

async function discover(
  directory: ReturnType<typeof personalCache>,
  projects: ProjectCatalogEntry[]
) {
  const overviews = createProjectConversationOverviews()
  const dispose = effect(() =>
    overviews.refresh({
      account: 'account',
      environment: 'zoo.dev',
      files: testFileOperations,
      directory,
      projects,
    })
  )
  expect(directory.read).not.toHaveBeenCalled()
  const close = overviews.observe()
  try {
    await vi.waitFor(() => expect(overviews.discovering.value).toBe(false))
    return overviews.entries.value
  } finally {
    close()
    dispose()
    overviews.clear()
    directory.read.mockClear()
  }
}

function cloudProject(id: string, revision: string, ids: string[] = []) {
  return {
    id,
    name: id,
    source: 'remote',
    status: 'cloud-only',
    readWriteAccess: true,
    remoteProjectId: id,
    projectPath: '/cloud/' + id,
    projectSettingsRevision: revision,
    readProjectSettings: vi.fn(async () => ({
      revision,
      contents: `title = "Private project"
[zookeeper."zoo.dev"]
conversation_ids = ${JSON.stringify(ids)}`,
    })),
  } satisfies ProjectCatalogEntry
}

it('restores chats and empty lists across sessions and reads only new or changed projects', async () => {
  const directory = personalCache()
  const id = crypto.randomUUID()
  const first = cloudProject('first', 'v1', [id])
  const empty = cloudProject('empty', 'v1')
  await discover(directory, [first, empty, cloudProject('changed', 'v1', [id])])
  expect(directory.write).toHaveBeenCalledOnce()
  expect(directory.write.mock.calls[0][1]).not.toContain('Private project')
  const updated = cloudProject('changed', 'v2')
  const added = cloudProject('added', 'v1')
  const result = await discover(directory, [
    { ...first, modified: 123 },
    empty,
    updated,
    added,
  ])
  expect(first.readProjectSettings).toHaveBeenCalledOnce()
  expect(empty.readProjectSettings).toHaveBeenCalledOnce()
  expect(updated.readProjectSettings).toHaveBeenCalledOnce()
  expect(added.readProjectSettings).toHaveBeenCalledOnce()
  expect(result.get('/cloud/first')).toEqual([id])
  expect(result.get('/cloud/changed')).toEqual([])
})

it('falls back to manifests when storage is corrupt or unavailable', async () => {
  const directory = personalCache('invalid JSON')
  directory.write.mockRejectedValue(new Error('read-only'))
  const id = crypto.randomUUID()
  const project = cloudProject('one', 'v1', [id])
  expect((await discover(directory, [project])).get('/cloud/one')).toEqual([id])
  directory.read.mockRejectedValueOnce(new Error('not available'))
  expect((await discover(directory, [project])).get('/cloud/one')).toEqual([id])
  expect(project.readProjectSettings).toHaveBeenCalledTimes(2)
})

it('never caches a newer download under the revision listed before a concurrent edit', async () => {
  const directory = personalCache()
  const newer = cloudProject('shared', 'v2')
  await discover(directory, [{ ...newer, projectSettingsRevision: 'v1' }])
  expect(directory.write).not.toHaveBeenCalled()
  const older = cloudProject('shared', 'v1')
  await discover(directory, [older])
  expect(older.readProjectSettings).toHaveBeenCalledOnce()
})

it('drops stale conversations if a changed manifest cannot be read', async () => {
  const overviews = createProjectConversationOverviews()
  const stop = overviews.observe()
  const scope = {
    account: 'a',
    environment: 'zoo.dev',
    files: testFileOperations,
  }
  const id = crypto.randomUUID()
  overviews.refresh({ ...scope, projects: [cloudProject('one', 'v1', [id])] })
  await vi.waitFor(() => expect(overviews.discovering.value).toBe(false))
  expect(overviews.entries.value.get('/cloud/one')).toEqual([id])
  const changed = cloudProject('one', 'v2')
  changed.readProjectSettings.mockRejectedValueOnce(new Error('unavailable'))
  overviews.refresh({ ...scope, projects: [changed] })
  expect(overviews.entries.value.has('/cloud/one')).toBe(false)
  await vi.waitFor(() => expect(overviews.discovering.value).toBe(false))
  expect(overviews.entries.value.get('/cloud/one')).toEqual([])
  stop()
})
