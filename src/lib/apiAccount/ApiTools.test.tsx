import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Analytics } from '@src/lib/apiAccount/Analytics'
import { calendar } from '@src/lib/apiAccount/analyticsData'
import { IntegrationsArea } from '@src/lib/apiAccount/Integrations'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))
vi.mock('@src/lib/kcClient', async () => {
  const { Client } = await import('@kittycad/lib')
  return {
    createKCClient: (_: string, __: undefined, options: RequestInit) =>
      new Client({
        fetch: (input, init) =>
          globalThis.fetch(input, { ...init, ...options }),
      }),
  }
})
vi.mock('@src/lib/openWindow', () => ({
  openExternalBrowserIfDesktop: () => undefined,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function call(id: string, status?: number, price?: number, date = new Date()) {
  return {
    id,
    status_code: status,
    price,
    created_at: date.toISOString(),
    endpoint: '/models?private=secret',
  }
}

it('groups requests by local day, drops duplicates and stops paging at the start of the period', async () => {
  const first = calendar(7)[0]
  const now = call('a', 200, 0.015)
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ items: [now, call('b', 500, 0.01)], next_page: 'next' })
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [
          now,
          call('c', undefined, undefined, first),
          call('d', 400, 2, new Date(first.getTime() - 1)),
        ],
        next_page: 'skip',
      })
    )
  vi.stubGlobal('fetch', request)
  render(<Analytics token="test" />)
  expect(
    await screen.findByRole('button', { name: 'Requests 3' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(request).toHaveBeenCalledTimes(2)
  expect(String(request.mock.calls[1][0])).toContain('page_token=next')
  expect(document.body.textContent).not.toContain('secret')
  expect(screen.getByText('Spend excludes 1 unpriced call.')).toBeVisible()
  expect(screen.getByText('1 pending.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Spend $0.025' }))
  const day = screen.getByRole('slider', { name: 'Spend by day' })
  expect(day).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('$0.025')
  )
  fireEvent.change(day, { target: { value: '0' } })
  expect(day).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('No prices')
  )
  fireEvent.click(screen.getByRole('button', { name: 'Failures 1' }))
  expect(screen.getByText(/Open API usage and check the status/)).toBeVisible()
})

it('distinguishes missing prices from a zero bill', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValueOnce(Response.json({ items: [call('one', 200)] }))
  )
  render(<Analytics token="test" />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Spend No prices' })
  )
  expect(screen.getByRole('status')).toHaveTextContent('cost is unknown')
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.queryByText('$0.00')).toBeNull()
})

it('marks a partial range and resumes from the next page without double counting', async () => {
  const request = vi.fn<typeof fetch>()
  for (const id of ['one', 'two', 'three'])
    request.mockResolvedValueOnce(
      Response.json({ items: [call(id, 200, 0)], next_page: id })
    )
  request.mockResolvedValueOnce(
    Response.json({ items: [call('four', 403, 1)] })
  )
  vi.stubGlobal('fetch', request)
  render(<Analytics token="test" />)
  expect(await screen.findByText(/Partial history/)).toBeVisible()
  const day = screen.getByRole('slider')
  fireEvent.change(day, { target: { value: '0' } })
  expect(day).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Not loaded')
  )
  fireEvent.click(screen.getByText('Load more'))
  expect(
    await screen.findByRole('button', { name: 'Requests 4' })
  ).toBeVisible()
  expect(String(request.mock.calls[3][0])).toContain('page_token=three')
  expect(screen.queryByText(/Partial history/)).toBeNull()
})

it('keeps the existing calls and partial warning when loading more fails', async () => {
  const request = vi.fn<typeof fetch>()
  for (const id of ['one', 'two', 'three']) {
    request.mockResolvedValueOnce(
      Response.json({ items: [call(id, 200)], next_page: id })
    )
  }
  request.mockRejectedValueOnce(new Error('offline'))
  request.mockResolvedValueOnce(
    Response.json({ items: [call('four', 200, 0)] })
  )
  vi.stubGlobal('fetch', request)
  render(<Analytics token="test" />)
  fireEvent.click(await screen.findByText('Load more'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load')
  expect(screen.getByText(/Partial history/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Requests 3' })).toBeVisible()
  fireEvent.click(screen.getByText('Retry'))
  expect(
    await screen.findByRole('button', { name: 'Requests 4' })
  ).toBeVisible()
  expect(String(request.mock.calls[4][0])).toContain('page_token=three')
  expect(screen.queryByText(/Partial history/)).toBeNull()
})

it('cancels stale ranges and recovers after an error or empty result', async () => {
  const old = Promise.withResolvers<Response>()
  const request = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(old.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(Response.json({ items: [call('latest', 200, 1)] }))
  vi.stubGlobal('fetch', request)
  render(<Analytics token="test" />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading')
  fireEvent.change(screen.getByLabelText('Analytics period'), {
    target: { value: '30' },
  })
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load')
  fireEvent.click(screen.getByText('Retry'))
  expect(await screen.findByText(/No recorded API calls/)).toBeVisible()
  old.resolve(Response.json({ items: [call('stale', 401, 100)] }))
  fireEvent.click(screen.getByLabelText('Refresh analytics'))
  expect(await screen.findByRole('slider')).toHaveAttribute('max', '29')
  expect(screen.getByRole('button', { name: 'Spend $1.00' })).toBeVisible()
})

it('selects the requested guide and falls back for an unknown guide', () => {
  const cli = render(<IntegrationsArea requestedGuide="cli" requestKey="1" />)
  const other = within(
    render(<IntegrationsArea requestedGuide="other" />).container
  )
  const pane = within(cli.container)
  expect(pane.getByText('Zoo CLI')).toBeVisible()
  fireEvent.click(pane.getByText('Editor'))
  cli.rerender(<IntegrationsArea requestedGuide="cli" requestKey="2" />)
  expect(pane.getByText('Zoo CLI')).toBeVisible()
  expect(other.getByText('Zoo MCP')).toBeVisible()
})

it('keeps setup choices local to each copy and only copies the selected command', async () => {
  const writeText = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('denied'))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const first = within(render(<IntegrationsArea />).container)
  const second = within(render(<IntegrationsArea />).container)
  expect(first.getByRole('link', { name: 'Setup guide' })).toHaveAttribute(
    'href',
    'https://zoo.dev/docs/developer-tools/mcp'
  )
  expect(first.getByText('Make a bracket with two holes.')).toBeVisible()
  expect(first.getByText('ZOO_API_TOKEN')).not.toBeVisible()
  expect(first.getByText('uvx zoo-mcp')).not.toBeVisible()
  fireEvent.click(first.getByText('Add your API token'))
  expect(first.getByText('ZOO_API_TOKEN')).toBeVisible()
  expect(first.getByText(/Keep the key out of chat/)).toBeVisible()
  fireEvent.click(second.getByText('Add Zoo to chat'))
  expect(first.getByText('ZOO_API_TOKEN')).toBeVisible()
  fireEvent.click(first.getByText('Terminal'))
  expect(first.getByText('STL for printing')).toBeVisible()
  fireEvent.click(first.getByText('Sign in'))
  fireEvent.click(first.getByLabelText('Copy zoo auth login'))
  expect(await first.findByText('Copied')).toBeInTheDocument()
  expect(writeText).toHaveBeenCalledWith('zoo auth login')
  expect(second.getByText('uvx zoo-mcp')).toBeVisible()
  fireEvent.click(first.getByText('Editor'))
  expect(first.getByText('KCL suggestion')).toBeVisible()
  fireEvent.click(first.getByText('Install the extension'))
  fireEvent.click(first.getByLabelText(/Copy code --install-extension/))
  expect(await first.findByRole('alert')).toHaveTextContent('copy it manually')
  expect(
    first.getByRole('link', { name: 'VS Code extension' })
  ).toHaveAttribute(
    'href',
    expect.stringContaining('KittyCAD.kcl-language-server')
  )
})
