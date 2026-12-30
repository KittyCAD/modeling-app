import { IDBFactory } from 'fake-indexeddb'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createPreviewCache } from '@src/lib/kcl/previews/cache'
import { createPreviewStore } from '@src/lib/kcl/previews/store'

const signal = new AbortController().signal
const inputs = {
  src: '/project/main.kcl',
  files: new Map([
    ['/project/main.kcl', new Uint8Array([1])],
    ['/project/part.kcl', new Uint8Array([2])],
    ['/project/body.bin', new Uint8Array([3])],
  ]),
  revision: 'mm',
}

function fixture() {
  const db = new IDBFactory()
  return (scope = 'alice', budget?: number) => {
    const cache = createPreviewCache(scope, createPreviewStore(db, budget))
    onTestFinished(cache.dispose)
    return cache
  }
}

it('persists thumbnails across reopen and keys exact inputs, settings and account', async () => {
  const start = fixture()
  const capture = vi.fn(async () => new Uint8Array([8]))
  const first = start()
  await first.image(inputs, signal, capture)
  first.dispose()
  const next = start()
  const files = new Map([...inputs.files].reverse())
  expect(await next.image({ ...inputs, files }, signal, capture)).toEqual(
    new Uint8Array([8])
  )
  expect(capture).toHaveBeenCalledOnce()
  await next.image({ ...inputs, src: '/project/part.kcl' }, signal, capture)
  await next.image({ ...inputs, revision: 'in' }, signal, capture)
  await start('bob').image(inputs, signal, capture)
  files.set('/project/body.bin', new Uint8Array([42]))
  await next.image({ ...inputs, files }, signal, capture)
  expect(capture).toHaveBeenCalledTimes(5)
})

it('shares a pending export until its final subscriber leaves', async () => {
  const cache = fixture()()
  const result = Promise.withResolvers<Uint8Array>()
  const capture = vi.fn((_signal: AbortSignal) => result.promise)
  const first = new AbortController()
  const second = new AbortController()
  const a = cache.image(inputs, first.signal, capture)
  const b = cache.image(inputs, second.signal, capture)
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce())
  first.abort()
  expect(capture.mock.calls[0][0].aborted).toBe(false)
  result.resolve(new Uint8Array([7]))
  await expect(a).rejects.toMatchObject({ name: 'AbortError' })
  expect(await b).toEqual(new Uint8Array([7]))
  expect(capture).toHaveBeenCalledOnce()
})

it('drops failed, empty and abandoned results, including work retired with the factory', async () => {
  const start = fixture()
  const cache = start()
  const missing = vi.fn(async () => undefined)
  await cache.image(inputs, signal, missing)
  await expect(
    cache.image(inputs, signal, async () => {
      throw new Error('failed')
    })
  ).rejects.toThrow('failed')
  const result = Promise.withResolvers<Uint8Array>()
  const capture = vi.fn((_signal: AbortSignal) => result.promise)
  const pending = cache.image(inputs, signal, capture)
  await vi.waitFor(() => expect(capture).toHaveBeenCalledOnce())
  cache.dispose()
  expect(capture.mock.calls[0][0].aborted).toBe(true)
  result.resolve(new Uint8Array([7]))
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await start().image(inputs, signal, missing)
  expect(missing).toHaveBeenCalledTimes(2)
})

it('evicts the least recently used thumbnail and skips oversized writes', async () => {
  const cache = fixture()('alice', 2)
  const clock = vi.spyOn(Date, 'now')
  onTestFinished(() => clock.mockRestore())
  const capture = vi.fn(async () => new Uint8Array([1]))
  let time = 0
  async function load(src: string) {
    clock.mockReturnValue(++time)
    await cache.image({ ...inputs, src }, signal, capture)
  }
  await load('a')
  await load('b')
  await load('a')
  await load('c')
  await cache.image(inputs, signal, async () => new Uint8Array(3))
  await load('a')
  expect(capture).toHaveBeenCalledTimes(3)
  await load('b')
  expect(capture).toHaveBeenCalledTimes(4)
})

it('keeps producing previews if the browser blocks storage', async () => {
  const db = new IDBFactory()
  vi.spyOn(db, 'open').mockImplementation(() => {
    throw new Error('Blocked')
  })
  const cache = createPreviewCache('alice', createPreviewStore(db))
  onTestFinished(cache.dispose)
  const bytes = new Uint8Array([8])
  expect(await cache.image(inputs, signal, async () => bytes)).toEqual(bytes)
})

it('replaces a cached entry on explicit retry', async () => {
  const cache = fixture()()
  const capture = vi.fn(async () => new Uint8Array([1]))
  await cache.image(inputs, signal, capture)
  await cache.image(
    { ...inputs, refresh: true },
    signal,
    async () => new Uint8Array([2])
  )
  expect(await cache.image(inputs, signal, capture)).toEqual(
    new Uint8Array([2])
  )
  expect(capture).toHaveBeenCalledOnce()
})
