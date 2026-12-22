import { createSearch } from '@src/lib/semanticSearch/client'
import { expect, test, vi } from 'vitest'

test('inputs share a worker and receive only their own replies', async () => {
  const worker = {
    terminate: vi.fn(),
    postMessage: vi.fn(),
    onmessage: vi.fn(),
  }
  const start = vi.fn(() => worker as unknown as Worker)
  const { search, dispose } = createSearch(start)
  expect(start).not.toHaveBeenCalled()
  const first = search.score('one', [['A']])
  const second = search.score('two', [['B']])
  expect(start).toHaveBeenCalledOnce()
  worker.onmessage({ data: { id: 2, scores: [1] } })
  await expect(second).resolves.toEqual([1])
  dispose()
  await expect(first).resolves.toEqual([])
  await expect(search.score('three', [['C']])).resolves.toEqual([])
  expect(worker.terminate).toHaveBeenCalledOnce()
})

test('worker startup failure leaves search available without suggestions', async () => {
  const start = vi.fn(() => {
    throw new Error('blocked')
  })
  const { search } = createSearch(start)
  await expect(search.score('one', [['A']])).resolves.toEqual([])
  await expect(search.score('two', [['B']])).resolves.toEqual([])
  expect(start).toHaveBeenCalledOnce()
})
