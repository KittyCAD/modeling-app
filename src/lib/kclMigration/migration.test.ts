import { it, expect, vi } from 'vitest'
import {
  migration,
  originalEdits,
  originals,
} from '@src/lib/kclMigration/migration'
const source = {
  project_id: 'local:abc',
  project_name: 'demo',
  active_file: 'part.kcl',
  current_files: { 'part.kcl': [97] },
}
const original = {
  conversationId: 'one',
  projectId: source.project_id,
  requestId: 'abc',
}
it('requires a saved project and a 2.0 entrypoint before asking the API for a snapshot', async () => {
  const request = migration(async (code) => (code === 'a' ? '2.0' : '3.0'))
  await expect(
    request.prepare({ ...source, project_id: 'local:/tmp/project' }, 'abc')
  ).rejects.toThrow('Save')
  await expect(
    request.prepare({ ...source, current_files: { 'part.kcl': [98] } }, 'abc')
  ).rejects.toThrow('2.0')
  expect(await request.prepare(source, 'abc')).toEqual({
    type: 'migrate_kcl',
    request: {
      request_id: 'abc',
      project_snapshot: { project_id: source.project_id, snapshot_id: 'abc' },
      target: '3.0',
      entrypoint: 'part.kcl',
      current_files: source.current_files,
    },
  })
})
it('invalidates recovery across conversations even while reading old receipts', async () => {
  let contents = JSON.stringify([original])
  const directory = {
    read: async () => contents,
    write: vi.fn(async (_name: string, value: string) => {
      contents = value
    }),
  }
  const store = originals(directory)
  store.record(original.projectId)
  await store.loaded()
  expect(store.find('one')).toBeUndefined()
  store.record(original.projectId, original)
  await store.loaded()
  const reopened = originals(directory)
  await reopened.loaded()
  expect(reopened.find('one')).toEqual(original)
  reopened.record(original.projectId, { ...original, conversationId: 'two' })
  expect(reopened.find('one')).toBeUndefined()
})
it('rejects an entire snapshot containing any unsafe path or invalid bytes', () => {
  for (const path of [
    '../outside.kcl',
    '/evil.kcl',
    '.zoo/config.kcl',
    'user.toml',
    'a\\b.kcl',
  ])
    expect(
      originalEdits('/project', { 'ok.kcl': [65], [path]: [0] })
    ).toBeInstanceOf(Error)
  expect(originalEdits('/project', { 'a.kcl': [256] })).toBeInstanceOf(Error)
  expect(
    originalEdits('/project', { 'a.kcl': [65], 'part.step': [255] })
  ).toMatchObject([{ contents: 'A' }, { contents: Uint8Array.of(255) }])
})
