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
  expect(screen.getByRole('heading', { name: 'Active keys 1' })).toBeVisible()
  expect(screen.queryByLabelText('Token label')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Get API Token' }))
  expect(screen.getByLabelText('Token label')).toHaveFocus()
  expect(screen.getByText(/paid jobs/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('button', { name: 'Get API Token' })).toHaveFocus()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Get API Token' }))
  expect(document.body.textContent).not.toContain('existing-secret')
  fireEvent.change(screen.getByLabelText('Token label'), {
    target: { value: 'Local' },
  })
  fireEvent.click(screen.getByText('Generate token'))
  expect(await screen.findByText('new-secret-5678')).toBeVisible()
  expect(screen.getByText('Copy token')).toHaveFocus()
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  fireEvent.click(screen.getByText('Copy token'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Copy failed')
  expect(screen.getByText('new-secret-5678')).toBeVisible()
  fireEvent.click(screen.getByText('Copy token'))
  expect(await screen.findByText('Copied')).toBeVisible()
  expect(writeText).toHaveBeenLastCalledWith('new-secret-5678')
  fireEvent.click(screen.getByText('Done'))
  expect(screen.getByRole('heading', { name: 'Active keys 2' })).toBeVisible()
  expect(document.body.textContent).not.toContain('new-secret')
  const old = screen.getByText('CI').closest('li')!
  fireEvent.click(within(old).getByText('Revoke'))
  expect(request).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText('Confirm revocation'))
  await waitFor(() => expect(screen.queryByText('CI')).toBeNull())
  expect(String(request.mock.calls.at(-1)?.[0])).toContain('old-id')
  expect(screen.getByText('****5678')).toBeVisible()
})

it('switches token shortcuts in place without creating a key or refetching', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  const list = render(<TokenList token="test" />)
  await screen.findByRole('heading', { name: 'Active keys 0' })
  list.rerender(<TokenList token="test" startCreating requestKey="1" />)
  expect(screen.getByLabelText('Token label')).toHaveFocus()
  list.rerender(<TokenList token="test" requestKey="2" />)
  expect(screen.queryByLabelText('Token label')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})

it('keeps new keys unavailable until the list loads and handles an empty account', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  render(<TokenList token="test" />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load')
  const create = screen.getByRole('button', { name: 'Get API Token' })
  expect(create).toBeDisabled()
  fireEvent.click(screen.getByText('Refresh'))
  expect(await screen.findByText('No apps have a key yet.')).toBeVisible()
  expect(create).toBeEnabled()
  expect(screen.getByText(/A token lets another app/)).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Active keys 0' })).toBeVisible()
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
          {
            id: 'failed',
            endpoint: '/file/mass?private=other',
            method: 'POST',
            status_code: 413,
            created_at: '2026-01-02',
          },
          {
            id: 'revoke',
            endpoint: '/user/api-tokens/private-value',
            method: 'DELETE',
            status_code: 204,
            price: 0,
            created_at: '2026-01-02',
          },
          {
            id: 'queued',
            endpoint: '/file/volume',
            method: 'POST',
            status_code: 202,
            created_at: '2026-01-02',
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
  expect(screen.getByText('Look up account')).toBeVisible()
  expect(screen.getByText('Calculate mass')).toBeVisible()
  expect(screen.getByText(/File too large/)).toBeVisible()
  expect(screen.getByText(/Accepted for processing/)).toBeVisible()
  expect(screen.getAllByText('No price listed')).toHaveLength(2)
  expect(screen.getByText('DELETE /user/api-tokens/{token}')).toBeVisible()
  expect(document.body.textContent).not.toContain('private')
  fireEvent.click(screen.getByText('Older'))
  expect(await screen.findByText(/No API calls yet/)).toBeVisible()
  expect(String(request.mock.calls.at(-1)?.[0])).toContain('page_token=next')
})
