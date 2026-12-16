import { afterEach, expect, it, vi } from 'vitest'
import { createPlannerStore, type Planner } from '@src/lib/cam/planner'

afterEach(() => vi.unstubAllGlobals())

it('keeps the working planner when a rebuild is unavailable or invalid', async () => {
  const fetchBuild = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response('invalid binary'))
  vi.stubGlobal('fetch', fetchBuild)
  const store = createPlannerStore()
  const previous: Planner = () => []
  store.planner.value = previous
  for (let i = 0; i < 2; i++) {
    await store.load()
    expect(store.planner.value).toBe(previous)
    expect(store.loadError.value?.message).toContain(
      'Still using the previous build'
    )
    expect(store.loading.value).toBe(false)
  }
  expect(fetchBuild).toHaveBeenLastCalledWith(
    '/__cam/facing_v1.wasm',
    expect.objectContaining({ cache: 'no-store', mode: 'same-origin' })
  )
})

it('ignores delayed failures after a newer request or disposal', async () => {
  const first = Promise.withResolvers<Response>()
  const second = Promise.withResolvers<Response>()
  const fetchBuild = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  vi.stubGlobal('fetch', fetchBuild)
  const store = createPlannerStore()
  const earlier = store.load()
  const later = store.load()
  expect(fetchBuild.mock.calls[0][1]?.signal?.aborted).toBe(true)
  first.reject(new Error('stale'))
  await earlier
  expect(store.loading.value).toBe(true)
  expect(store.loadError.value).toBeUndefined()
  store.dispose()
  expect(fetchBuild.mock.calls[1][1]?.signal?.aborted).toBe(true)
  second.reject(new Error('closed'))
  await later
  expect(store.loadError.value).toBeUndefined()
})
