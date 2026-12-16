import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'
import { PersistentFileSceneCache } from '@src/lib/kcl/scene/persistentFileSceneCache'

afterEach(() => vi.unstubAllGlobals())

it.each([undefined, 999])(
  'treats a stored revision with version %s as a miss before decoding',
  async (version) => {
    vi.resetModules()
    vi.stubGlobal('indexedDB', new IDBFactory())
    const decompress = vi.fn()
    vi.stubGlobal('DecompressionStream', decompress)
    const { readPersistedFileScene } = await import(
      '@src/lib/kcl/scene/persistedRevision'
    )

    const invalid = { bytes: new Uint8Array([0xff]), gzip: true }
    const storage = new PersistentFileSceneCache()
    await storage.put(
      'revision',
      { version, metadata: invalid, glb: invalid, sketch: invalid },
      3
    )

    await expect(readPersistedFileScene('revision')).resolves.toBeUndefined()
    expect(decompress).not.toHaveBeenCalled()
  }
)
