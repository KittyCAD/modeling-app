import { posix } from 'node:path'
import git from '@src/lib/git/registry'
import { versionHistorySourcesFacet } from '@src/lib/versionControl/registry/contract'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import { Registry, slot } from 'plankton'
import { expect, it, onTestFinished, vi } from 'vitest'

it('retires snapshots and late results when the Git provider is replaced', async () => {
  const registry = new Registry()
  const extensions = slot()
  onTestFinished(async () => {
    vi.unstubAllGlobals()
    await registry.dispose()
  })
  await registry.configure([extensions])
  const providers = registry.observe(versionHistorySourcesFacet)
  const mounts = registry.observe(fileOperationsMountsFacet)
  vi.stubGlobal('electron', undefined)
  await registry.replace(extensions, [git])
  expect(providers.value).toHaveLength(0)
  expect(mounts.value).toHaveLength(0)
  await registry.replace(extensions, [])

  const address = { type: 'local' as const, path: '/project' }
  const request = Promise.withResolvers<{ items: [] }>()
  const list = vi
    .fn()
    .mockReturnValueOnce(request.promise)
    .mockResolvedValue({ items: [] })
  const read = vi.fn().mockResolvedValue([])
  vi.stubGlobal('electron', { path: posix, gitVersions: { list, read } })
  await registry.replace(extensions, [git])
  expect(
    providers.value[0].bind({ type: 'cloud', projectId: 'one' })
  ).toBeUndefined()
  const source = providers.value[0].bind(address)!
  const signal = new AbortController().signal
  const saved = await source.open('old', signal)
  const pending = source.history!.list(undefined, signal)
  expect(mounts.value).toHaveLength(1)
  await registry.replace(extensions, [])
  expect(saved.signal.aborted).toBe(true)
  expect(mounts.value).toHaveLength(0)
  expect(providers.value).toHaveLength(0)

  await registry.replace(extensions, [git])
  const replacement = providers.value[0].bind(address)!
  request.resolve({ items: [] })
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await expect(source.open('old', signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(read).toHaveBeenCalledOnce()
  await expect(replacement.history!.list(undefined, signal)).resolves.toEqual({
    items: [],
  })
})
