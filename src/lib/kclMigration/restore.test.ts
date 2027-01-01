import { signal } from '@preact/signals-core'
import { afterEach, it, expect, vi } from 'vitest'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import {
  legacyOriginal,
  retireLegacyOriginal,
  restoreOriginal,
} from '@src/lib/kclMigration/restore'

afterEach(() => vi.unstubAllGlobals())

it.each([true, false])(
  'rechecks the project after download before starting one undo group (changed %s)',
  async (changed) => {
    const project = signal({
      contents: { path: '/files' },
      storage: { projectId: 'a' },
    })
    const opening = {
      project,
      signal: new AbortController().signal,
    } as unknown as OpenProjectSession
    const group = { applyEdits: vi.fn(), finish: vi.fn() }
    const begin = vi.fn(() => group)
    vi.stubGlobal('fetch', async () => {
      if (changed)
        project.value = { ...project.peek(), storage: { projectId: 'b' } }
      return Response.json({ 'a.kcl': [65], 'b.kcl': [66] })
    })
    const issue = await restoreOriginal(
      opening,
      'cloud:a',
      'migration',
      'token',
      () => true,
      begin
    )
    if (changed) {
      expect(issue).toBeInstanceOf(Error)
      expect(begin).not.toHaveBeenCalled()
    } else {
      expect(issue).toBeUndefined()
      expect(group.applyEdits).toHaveBeenCalledWith('/files', [
        expect.objectContaining({ contents: 'A' }),
        expect.objectContaining({ contents: 'B' }),
      ])
      expect(group.finish).toHaveBeenCalledOnce()
    }
  }
)
it('requires both saved legacy identifiers and retires them after another prompt', () => {
  const saved = new Map([
    ['zookeeper.migrationRestoreCandidate./files', 'r'],
    [
      'zookeeper.migrationOriginals.chat',
      JSON.stringify([{ requestId: 'r', projectId: 'local:a' }]),
    ],
  ])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key),
    removeItem: (key: string) => saved.delete(key),
  })
  expect(legacyOriginal('/files', 'chat', 'local:b')).toBeUndefined()
  expect(legacyOriginal('/files', 'chat', 'local:a')?.requestId).toBe('r')
  retireLegacyOriginal('/files')
  expect(legacyOriginal('/files', 'chat', 'local:a')).toBeUndefined()
})
