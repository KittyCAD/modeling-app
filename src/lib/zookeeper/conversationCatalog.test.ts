import { createConversationCatalog } from '@src/lib/zookeeper/conversationCatalog'
import { addConversationReplayCandidates } from '@src/lib/zookeeper/registry/projectConversations'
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

it.each([
  [`${'x'.repeat(138)}😀Z`, `${'x'.repeat(138)}😀Z`],
  [`${'x'.repeat(139)}😀Z`, `${'x'.repeat(139)}😀`],
  [`${'x'.repeat(140)}😀Z`, 'x'.repeat(140)],
  ['  \n ', ''],
])(
  'limits history summaries to 140 code points (case %#)',
  async (prompt, expected) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(page(prompt, null)))
    const catalog = createConversationCatalog()
    await catalog.load('token')
    expect(catalog.entries.value.get(prompt)?.summary).toBe(expected)
  }
)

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

it('prioritizes an older chat with a newer update once its page is loaded', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(page('newer chat', 'page-2'))
    .mockResolvedValueOnce(
      page('reopened chat', 'page-3', '2026-12-02T00:00:00Z')
    )
  vi.stubGlobal('fetch', fetch)
  const catalog = createConversationCatalog()
  const latest = () => {
    const candidates = new Map<string, number>()
    addConversationReplayCandidates(
      candidates,
      {
        path: '/projects/bracket',
        savedIds: ['reopened chat', 'newer chat'],
        catalog: catalog.entries.peek(),
        preparingPrompts: new Map(),
      },
      1,
      false
    )
    return [...candidates.keys()]
  }

  await catalog.load('token')
  expect(latest()).toEqual(['newer chat'])
  expect(fetch).toHaveBeenCalledTimes(1)
  await catalog.loadMore()
  expect(latest()).toEqual(['reopened chat'])
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(catalog.hasMore.value).toBe(true)
})
