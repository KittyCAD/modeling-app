import fc from 'fast-check'
import { createConversationCatalog } from '@src/lib/zookeeper/next/conversationCatalog'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

function page(
  id: string,
  nextPage: string | null,
  updatedAt = '2026-12-01T00:00:00Z'
) {
  return Response.json({
    items: [
      {
        id,
        first_prompt: id,
        updated_at: updatedAt,
      },
    ],
    next_page: nextPage,
  })
}

it('loads one page at a time and keeps the conversations already loaded', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(page('recent', 'older'))
    .mockResolvedValueOnce(page('older', null))
  vi.stubGlobal('fetch', fetch)
  const catalog = createConversationCatalog()

  await catalog.load('token')

  expect([...catalog.entries.value.keys()]).toEqual(['recent'])
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(catalog.hasMore.value).toBe(true)

  await catalog.loadMore()

  expect([...catalog.entries.value.keys()]).toEqual(['recent', 'older'])
  expect(String(fetch.mock.calls[1]?.[0])).toContain('page_token=older')
  expect(catalog.hasMore.value).toBe(false)
  await catalog.loadMore()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('lets a failed first page be requested again without skipping chats', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new Error('Connection reset'))
    .mockResolvedValueOnce(page('recent', 'older'))
    .mockResolvedValueOnce(page('older', null))
  vi.stubGlobal('fetch', fetch)
  const catalog = createConversationCatalog()

  expect(await catalog.load('token')).toBeInstanceOf(Error)
  expect(catalog.entries.value.size).toBe(0)
  expect(catalog.loading.value).toBe(false)
  expect(catalog.hasMore.value).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(1)

  await catalog.loadMore()
  expect(String(fetch.mock.calls[1]?.[0])).toBe(
    String(fetch.mock.calls[0]?.[0])
  )
  expect([...catalog.entries.value.keys()]).toEqual(['recent'])
  expect(catalog.hasMore.value).toBe(true)

  await catalog.loadMore()
  expect(String(fetch.mock.calls[2]?.[0])).toContain('page_token=older')
  expect([...catalog.entries.value.keys()]).toEqual(['recent', 'older'])
  expect(catalog.hasMore.value).toBe(false)
})

it('keeps a failed page available to retry and ignores duplicate requests while loading', async () => {
  const response = Promise.withResolvers<Response>()
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(page('recent', 'older'))
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(page('older', null))
  vi.stubGlobal('fetch', fetch)
  const catalog = createConversationCatalog()
  await catalog.load('token')

  const loading = catalog.loadMore()
  await catalog.loadMore()
  expect(fetch).toHaveBeenCalledTimes(2)
  response.reject(new Error('Request failed'))
  expect(await loading).toBeInstanceOf(Error)
  expect([...catalog.entries.value.keys()]).toEqual(['recent'])
  expect(catalog.hasMore.value).toBe(true)

  await catalog.loadMore()
  expect(String(fetch.mock.calls[2]?.[0])).toContain('page_token=older')
  expect([...catalog.entries.value.keys()]).toEqual(['recent', 'older'])
})

it('does not add a page from a previous account after switching accounts', async () => {
  const response = Promise.withResolvers<Response>()
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(page('old account', 'older'))
    .mockReturnValueOnce(response.promise)
    .mockResolvedValueOnce(page('new account', null))
  vi.stubGlobal('fetch', fetch)
  const catalog = createConversationCatalog()
  await catalog.load('old token')

  const loading = catalog.loadMore()
  await catalog.load('new token')
  response.resolve(page('old account older page', null))
  await loading

  expect([...catalog.entries.value.keys()]).toEqual(['new account'])
  expect(catalog.hasMore.value).toBe(false)
})

it('never scans remaining catalog pages on startup or prefetches after a burst of load requests', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 10000 }),
      fc.array(fc.integer({ min: 1, max: 8 }), { maxLength: 6 }),
      async (pageCount, bursts) => {
        let calls = 0
        const fetch = vi.fn(async () => {
          const current = ++calls
          return page(
            String(current),
            current < pageCount ? String(current + 1) : null
          )
        })
        vi.stubGlobal('fetch', fetch)
        const catalog = createConversationCatalog()
        try {
          expect(fetch).not.toHaveBeenCalled()
          await catalog.load('token')
          expect(fetch).toHaveBeenCalledTimes(1)
          for (const [i, count] of bursts.entries()) {
            await Promise.all(
              Array.from({ length: count }, () => catalog.loadMore())
            )
            const expected = Math.min(pageCount, i + 2)
            expect(fetch).toHaveBeenCalledTimes(expected)
            expect(catalog.entries.peek().size).toBe(expected)
            expect(catalog.hasMore.peek()).toBe(expected < pageCount)
          }
        } finally {
          catalog.clear()
          vi.unstubAllGlobals()
        }
      }
    ),
    { numRuns: 30 }
  )
})
