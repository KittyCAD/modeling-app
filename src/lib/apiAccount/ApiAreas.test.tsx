import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CallHistory, TokenList } from '@src/lib/apiAccount/ApiAreas'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
vi.mock('@src/lib/kcClient', async () => {
  const { Client } = await import('@kittycad/lib')
  return { createKCClient: () => new Client({ fetch: globalThis.fetch }) }
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('masks existing tokens, shows a new secret once and confirms revocation by ID', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: 'old-id',
            label: 'CI',
            token: 'existing-secret-1234',
            is_valid: true,
            created_at: '2026-01-01',
          },
        ],
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        id: 'new-id',
        token: 'new-secret-5678',
        label: 'Local',
        is_valid: true,
        created_at: '2026-01-02',
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', request)
  render(<TokenList token="test" />)
  expect(await screen.findByText('****1234')).toBeVisible()
  expect(document.body.textContent).not.toContain('existing-secret')
  fireEvent.change(screen.getByLabelText('Token label'), {
    target: { value: 'Local' },
  })
  fireEvent.click(screen.getByText('Generate token'))
  expect(await screen.findByText('new-secret-5678')).toBeVisible()
  fireEvent.click(screen.getByText('Done'))
  expect(document.body.textContent).not.toContain('new-secret')
  const old = screen.getByText('CI').closest('li')!
  fireEvent.click(within(old).getByText('Revoke'))
  expect(request).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText('Confirm revocation'))
  await waitFor(() => expect(screen.queryByText('CI')).toBeNull())
  expect(String(request.mock.calls.at(-1)?.[0])).toContain('old-id')
  expect(screen.getByText('****5678')).toBeVisible()
})

it('pages through personal usage without displaying query parameters', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: 'call',
            endpoint: '/user?private=value',
            method: 'GET',
            status_code: 200,
            price: 0.025,
            created_at: '2026-01-01',
          },
        ],
        next_page: 'next',
      })
    )
    .mockResolvedValueOnce(Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  render(<CallHistory token="test" />)
  expect(await screen.findByText('GET /user')).toBeVisible()
  expect(screen.getByText('$0.025')).toBeVisible()
  expect(document.body.textContent).not.toContain('private')
  fireEvent.click(screen.getByText('Older'))
  expect(await screen.findByText('No API calls yet.')).toBeVisible()
  expect(String(request.mock.calls.at(-1)?.[0])).toContain('page_token=next')
})
