import { expect, it, vi } from 'vitest'
import { createReplacementQueue } from '@src/lib/registryReplacements/queue'

it('releases a waiting owner without interrupting a replacement already in progress', async () => {
  const { enqueue, settled } = createReplacementQueue()
  const owner = new AbortController()
  const started = Promise.withResolvers<undefined>()
  const release = Promise.withResolvers<undefined>()
  const skipped = vi.fn(async () => 'stale')
  const lifetime = { signal: owner.signal, cancelled: 'cancelled' }
  const first = enqueue(async () => {
    started.resolve(undefined)
    await release.promise
    return 'published'
  }, lifetime)
  const second = enqueue(skipped, lifetime)
  await started.promise
  owner.abort()
  expect(await second).toBe('cancelled')
  expect(await enqueue(skipped, lifetime)).toBe('cancelled')
  release.resolve(undefined)
  expect(await first).toBe('published')
  await settled()
  expect(skipped).not.toHaveBeenCalled()
})

it('reports a rejection to its caller and drains work added during publication', async () => {
  const { enqueue, settled } = createReplacementQueue()
  const events: string[] = []
  const failure = new Error('failed')
  const first = enqueue(async () => {
    void enqueue(async () => {
      await Promise.resolve()
      events.push('cleanup')
    })
    return Promise.reject(failure)
  })
  const second = enqueue(async () => events.push('next'))
  const done = settled().then(() => events.push('settled'))
  await expect(first).rejects.toBe(failure)
  expect(await second).toBe(1)
  await done
  expect(events).toEqual(['next', 'cleanup', 'settled'])
})
