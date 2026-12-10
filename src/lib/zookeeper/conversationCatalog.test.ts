import { createConversationCatalog } from '@src/lib/zookeeper/conversationCatalog'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

function page(id: string, nextPage: string | null) {
  return Response.json({
    items: [
      {
        id,
        first_prompt: id,
        updated_at: '2026-12-01T00:00:00Z',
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
