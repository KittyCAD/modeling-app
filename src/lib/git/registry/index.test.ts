import { posix } from 'node:path'
import git from '@src/lib/git/registry'
import { versionHistorySourcesFacet } from '@src/lib/versionControl/registry/contract'
import { Registry } from 'plankton'
import { expect, it, onTestFinished, vi } from 'vitest'

it('retires desktop Git snapshots and pending history requests on removal', async () => {
  const registry = new Registry()
  onTestFinished(async () => {
    vi.unstubAllGlobals()
    await registry.dispose()
  })
  vi.stubGlobal('electron', undefined)
  await registry.configure([git])
  expect(registry.get(versionHistorySourcesFacet)).toHaveLength(0)
  await registry.configure([])

  const request = Promise.withResolvers<{ items: [] }>()
  vi.stubGlobal('electron', {
    path: posix,
    gitVersions: { list: () => request.promise, read: async () => [] },
  })
  await registry.configure([git])
  const [provider] = registry.get(versionHistorySourcesFacet)
  expect(provider.bind({ type: 'cloud', projectId: 'one' })).toBeUndefined()
  const source = provider.bind({ type: 'local', path: '/project' })!
  const signal = new AbortController().signal
  const saved = await source.open('old', signal)
  const pending = source.history!.list(undefined, signal)

  await registry.configure([])
  expect(saved.signal.aborted).toBe(true)
  request.resolve({ items: [] })
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})
