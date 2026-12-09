import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PersistentFileSceneCache } from '@src/lib/kcl/scene/persistentFileSceneCache'

describe('persistent file scene cache', () => {
  beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
  afterEach(() => vi.unstubAllGlobals())

  it('stores distinct revisions and evicts the least recently accessed revision at the count limit', async () => {
    const one = new PersistentFileSceneCache<string>({
      maxBytes: 100,
      maxRevisions: 2,
    })
    await one.put('project/main/A', 'A', 1)
    await one.put('project/main/B', 'B', 1)

    const two = new PersistentFileSceneCache<string>({
      maxBytes: 100,
      maxRevisions: 2,
    })
    expect(await two.get('project/main/A')).toBe('A')
    await two.put('other-project/main/C', 'C', 1)

    expect(await one.get('project/main/B')).toBeUndefined()
    expect(await one.get('project/main/A')).toBe('A')
    expect(await one.get('other-project/main/C')).toBe('C')
  })

  it('applies the byte limit across concurrent writers and accounts for replacements', async () => {
    const limits = { maxBytes: 10, maxRevisions: 100 }
    const one = new PersistentFileSceneCache<string>(limits)
    const two = new PersistentFileSceneCache<string>(limits)
    await Promise.all([one.put('A', 'A', 3), two.put('B', 'B', 3)])
    await two.put('A', 'A2', 5)
    expect(await one.get('B')).toBe('B')
    expect(await one.get('A')).toBe('A2')
    await one.put('C', 'C', 5)
    expect(await two.get('B')).toBeUndefined()
    expect(await two.get('A')).toBe('A2')
    expect(await two.get('C')).toBe('C')

    await one.put('too-big', 'uncacheable', 11)
    expect(await two.get('too-big')).toBeUndefined()
    expect(await two.get('A')).toBe('A2')
  })

  it('treats unavailable storage as a miss', async () => {
    vi.stubGlobal('indexedDB', undefined)
    const cache = new PersistentFileSceneCache<string>()
    await expect(cache.put('key', 'value', 1)).resolves.toBeUndefined()
    await expect(cache.get('key')).resolves.toBeUndefined()
  })
})
