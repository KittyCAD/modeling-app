import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { area } from '@src/lib/workspaces/presets'
import { ApiReference } from '@src/lib/apiAccount/ApiReference'
import {
  apiWorkflows,
  deliveryAddresses,
  docsFor,
  bundledEndpoints,
} from '@src/lib/apiAccount/apiCatalog'

// Keep the missing-page case reproducible after the public docs catch up.
vi.mock('@src/lib/apiAccount/endpoints.json', async (original) => {
  const catalog = await original<{
    default: Record<string, (string | null)[]>
  }>()
  return {
    default: {
      ...catalog.default,
      'GET /user/zookeeper/simulation-permission': [null, 'Read permission.'],
      'PUT /user/zookeeper/simulation-permission': [null, 'Change permission.'],
    },
  }
})

vi.mock('@src/lib/openWindow', () => ({
  openExternalBrowserIfDesktop: () => undefined,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opens an example and drills into one topic without executing an API call', async () => {
  const request = vi.fn<typeof fetch>(() => new Promise(() => {}))
  vi.stubGlobal('fetch', request)
  render(<ApiReference />)
  const modeling = within(screen.getByRole('group', { name: '3D Modeling' }))
  expect(modeling.getAllByRole('button')).toHaveLength(4)
  const solid = modeling.getByRole('button', { name: /Solid modeling/ })
  fireEvent.click(solid)
  const example = within(
    await screen.findByRole('dialog', { name: 'Build a mounting plate' })
  )
  expect(example.getByText('One solid, 80 × 40 × 5 mm')).toBeVisible()
  expect(example.getByRole('link')).toHaveAttribute(
    'href',
    expect.stringContaining('/api/modeling/')
  )
  fireEvent.click(example.getByRole('button', { name: 'Close example' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(modeling.getByRole('button', { name: /Engine API/ }))
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Explore 3D Modeling',
    })
  )
  expect(screen.queryByRole('group', { name: 'AI-Powered CAD' })).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('1 endpoint')
  fireEvent.click(screen.getByRole('button', { name: /All Zoo APIs/ }))
  expect(screen.getByRole('group', { name: 'AI-Powered CAD' })).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  expect(request).toHaveBeenCalledWith(
    expect.stringMatching(/\/$/),
    expect.objectContaining({ credentials: 'omit' })
  )
})

it('links every task to its published endpoint and keeps the five topics distinct', () => {
  expect(apiWorkflows).toHaveLength(5)
  const tasks = apiWorkflows.flatMap((group) => [...group.tasks])
  expect(tasks).toHaveLength(15)
  for (const task of [...tasks, deliveryAddresses]) {
    for (const call of task.calls)
      expect(docsFor(call, bundledEndpoints), call).toMatch(
        /^https:\/\/zoo\.dev\/docs\/developer-tools\/api\//
      )
  }
  expect(
    bundledEndpoints.find(
      (item) => item.call === 'GET /org/factory/jobs/{job_id}'
    )?.topic
  ).toBe('Manufacturing')
  expect(
    bundledEndpoints.find((item) => item.call === 'POST /file/conversion')
      ?.topic
  ).toBe('CAD File Conversion')
})

it('restores endpoint filters only in the same tab and API reference pane', () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  const tab = () => ({ get: () => area('api.playground', 'global') })
  const first = { id: 'reference', arrangement: tab() }
  const search = () =>
    screen.getByRole('searchbox', { name: 'Search endpoints' })
  const topic = () => screen.getByRole('button', { name: 'Geometry Analysis' })

  const view = render(<ApiReference placement={first} />)
  fireEvent.change(search(), { target: { value: 'volume' } })
  fireEvent.click(topic())
  expect(topic()).toHaveAttribute('aria-pressed', 'true')
  view.unmount()

  const next = render(
    <ApiReference placement={{ id: first.id, arrangement: tab() }} />
  )
  expect(search()).toHaveValue('')
  next.rerender(<ApiReference placement={{ ...first, id: 'second' }} />)
  expect(topic()).toHaveAttribute('aria-pressed', 'false')
  next.rerender(<ApiReference placement={first} />)
  expect(search()).toHaveValue('volume')
  expect(topic()).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  next.unmount()

  render(<ApiReference placement={first} />)
  expect(search()).toHaveValue('')
  expect(topic()).toHaveAttribute('aria-pressed', 'false')
})

it('combines text and topic filters, opens the correct reference and clears empty results', () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  render(<ApiReference />)
  fireEvent.click(screen.getByRole('button', { name: 'Find an endpoint' }))
  const search = screen.getByRole('searchbox', { name: 'Search endpoints' })
  expect(search).toHaveFocus()
  fireEvent.change(search, { target: { value: 'POST /file/mass' } })
  expect(screen.getByRole('status')).toHaveTextContent('1 endpoint')
  expect(
    screen.getByRole('link', { name: /POST \/file\/mass/ })
  ).toHaveAttribute(
    'href',
    'https://zoo.dev/docs/developer-tools/api/file/get-cad-file-mass'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Manufacturing' }))
  expect(screen.getByText(/No matches/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByRole('status')).toHaveTextContent(
    bundledEndpoints.length + ' endpoints'
  )
  expect(search).toHaveValue('')
})

const schema = {
  paths: {
    '/user/billing/offers': {
      get: {
        summary: 'List offers/quotes, including tax.',
        tags: ['users', 'payments'],
      },
      post: { summary: 'Private offer.', tags: ['payments', 'hidden'] },
      put: { summary: 'Preview offer.', tags: ['beta', 'payments'] },
      parameters: [{ name: 'currency' }],
    },
    '/ws/modeling/commands': {
      get: { summary: 'Connect to modeling.', tags: ['modeling'] },
    },
  },
}

it('keeps the active search and topic when the public schema replaces the saved reference', async () => {
  const pending = Promise.withResolvers<Response>()
  const request = vi.fn<typeof fetch>(() => pending.promise)
  vi.stubGlobal('fetch', request)
  const { unmount } = render(<ApiReference />)
  const search = screen.getByRole('searchbox')
  fireEvent.click(screen.getByRole('button', { name: 'Billing and plans' }))
  fireEvent.change(search, { target: { value: '/user/billing/offers' } })
  expect(screen.getByText(/No matches/)).toBeVisible()
  await act(async () => pending.resolve(Response.json(schema)))
  expect(search).toHaveValue('/user/billing/offers')
  expect(
    screen.getByRole('button', { name: 'Billing and plans' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(
    screen.getByRole('link', { name: /GET \/user\/billing\/offers/ })
  ).toHaveAttribute(
    'href',
    'https://zoo.dev/docs/developer-tools/api/payments/list-offers-quotes,-including-tax'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByRole('status')).toHaveTextContent('2 endpoints')
  fireEvent.click(screen.getByRole('button', { name: /Solid modeling/ }))
  expect(
    within(await screen.findByRole('dialog')).getByRole('link')
  ).toHaveAttribute(
    'href',
    'https://zoo.dev/docs/developer-tools/api/modeling/connect-to-modeling'
  )
  unmount()
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
})

it.each([
  ['network error', () => Promise.reject(new Error('Offline'))],
  [
    'failed request',
    () => Promise.resolve(Response.json(schema, { status: 503 })),
  ],
  [
    'invalid schema',
    () =>
      Promise.resolve(
        Response.json({ paths: { '/test': { get: { tags: [null] } } } })
      ),
  ],
])('keeps the saved reference on %s and can retry', async (_, fail) => {
  const request = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(fail)
    .mockResolvedValue(Response.json(schema))
  vi.stubGlobal('fetch', request)
  render(<ApiReference />)
  const retry = await screen.findByRole('button', { name: 'Retry refresh' })
  expect(screen.getByText('POST /file/mass')).toBeVisible()
  fireEvent.click(retry)
  expect(await screen.findByText('GET /user/billing/offers')).toBeVisible()
  expect(screen.queryByText('POST /file/mass')).toBeNull()
  expect(screen.queryByText('Retry refresh')).toBeNull()
})

it('shows the inputs for quotes and distinguishes address verification from saving', async () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  render(<ApiReference />)
  fireEvent.click(screen.getByRole('button', { name: /Quotes/ }))
  const quote = within(await screen.findByRole('dialog'))
  expect(quote.getByText(/job_id.*quote_id.*payment_attempt_id/)).toBeVisible()
  expect(quote.getByText(/full price/i)).toBeVisible()
  fireEvent.click(quote.getByRole('button', { name: 'Close example' }))
  fireEvent.click(screen.getByRole('button', { name: /Factory endpoints/ }))
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Delivery addresses',
    })
  )
  const address = within(screen.getByRole('dialog'))
  expect(address.getByText(/without saving/i)).toBeVisible()
  expect(address.getByText(/verification status/i)).toBeVisible()
})

it('links the GLB example to both conversion and async results', async () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  render(<ApiReference />)
  fireEvent.click(screen.getByRole('button', { name: /Web viewers/ }))
  const card = within(await screen.findByRole('dialog'))
  expect(card.getAllByRole('link').map((link) => link.textContent)).toEqual([
    'POST /file/conversion',
    'GET /async/operations/{id}',
  ])
})

it('keeps schema-only operations searchable without sending users to missing pages', async () => {
  const path = '/user/zookeeper/simulation-permission'
  vi.stubGlobal('fetch', async () =>
    Response.json({
      paths: {
        [path]: {
          get: { summary: 'Read simulation permission.', tags: ['ml'] },
          put: { summary: 'Change simulation permission.', tags: ['ml'] },
        },
      },
    })
  )
  render(<ApiReference />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: path } })
  expect(await screen.findByText('Read simulation permission.')).toBeVisible()
  for (const method of ['GET', 'PUT']) {
    const entry = screen.getByText(method + ' ' + path)
    expect(entry).toBeVisible()
    expect(entry.closest('a')).toBeNull()
  }
})
