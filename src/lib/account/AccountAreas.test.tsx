import '@src/lib/projectSession/next/testFeature'
import { signal } from '@preact/signals-core'
import type { UserOrgInfo, UserResponse } from '@kittycad/lib'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { Registry } from 'plankton'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountArea, BillingArea } from '@src/lib/account/AccountAreas'
import account from '@src/lib/account/registry'
import workspaces from '@src/lib/workspaces/registry'
import { leaves } from '@src/lib/workspaces/layout'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

const user: UserResponse = {
  id: 'alice',
  first_name: 'Alice',
  last_name: 'Chen',
  email: 'alice@example.org',
  image: '',
  created_at: '',
  updated_at: '',
  allow_pay_as_you_go: true,
  github: 'alicechen',
}
const organization = {
  current: signal<UserOrgInfo>(),
  loading: signal(false),
  error: signal<Error>(),
  refresh: vi.fn(),
}
const auth = {
  user: signal<UserResponse | undefined>(user),
  token: signal('test'),
  isLoggedIn: signal(true),
  organization,
  send: vi.fn(({ user }: { user: UserResponse }) => {
    auth.user.value = user
  }),
}
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry: { required: () => auth } }),
}))
vi.mock('@src/lib/kcClient', async () => {
  const { Client } = await import('@kittycad/lib')
  return { createKCClient: () => new Client({ fetch: globalThis.fetch }) }
})
const request = vi.fn<typeof fetch>()
beforeEach(() => {
  auth.user.value = user
  auth.isLoggedIn.value = true
  organization.current.value = undefined
  organization.error.value = undefined
  organization.loading.value = false
  request.mockReset().mockImplementation(async (url, init) => {
    const { pathname, searchParams } = new URL(String(url))
    if (pathname === '/user/oauth2/providers') return Response.json(['github'])
    if (pathname === '/user/email-marketing-consent')
      return Response.json({
        status: 'pending',
        requested_at: new Date().toISOString(),
      })
    if (pathname === '/user' && init?.method === 'PUT')
      return Response.json({ ...user, ...JSON.parse(String(init.body)) })
    if (pathname.endsWith('/subscriptions'))
      return Response.json({
        modeling_app: {
          name: 'pro',
          monthly_pay_as_you_go_api_credits: 7200,
          price: { type: 'flat', price: 50, interval: 'month' },
        },
      })
    if (pathname.endsWith('/balance'))
      return Response.json({
        monthly_api_credits_remaining_monetary_value: 12.5,
        stable_api_credits_remaining_monetary_value: 3,
        total_due: 0,
      })
    if (pathname.endsWith('/methods'))
      return Response.json({
        items: [
          {
            id: 'card',
            card: {
              last4: '9209',
              brand: 'visa',
              exp_month: 11,
              exp_year: 2099,
            },
          },
        ],
        default_payment_method_id: 'card',
      })
    if (pathname.endsWith('/payment/invoices'))
      return Response.json({
        items: [
          {
            number: pathname.startsWith('/org')
              ? 'ORG-1'
              : searchParams.has('page_token')
                ? 'INV-2'
                : 'INV-1',
            total: 24.25,
            currency: 'usd',
            created_at: '2026-01-01',
            status: 'paid',
            pdf: 'javascript:alert(1)',
          },
        ],
        next_page: searchParams.has('page_token') ? undefined : 'next',
      })
    if (pathname.endsWith('/factory/invoices'))
      return Response.json({ items: [] })
    return new Response(null, { status: 500 })
  })
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('offers both global areas independently and places them together in Account', async () => {
  const registry = new Registry()
  try {
    await registry.configure([workspaces, account])
    const areas = registry.get(workspaceAreasFacet)
    const workspace = registry
      .get(workspaceDefinitionsFacet)
      .find((c) => c.workspace.label === 'Account')?.workspace
    if (!workspace) throw new Error('Missing Account workspace')
    expect(workspace.defaultScope).toBe('global')
    expect(
      leaves(workspace.layout).map(
        (leaf) =>
          areas.find(
            (area) => area.id === leaf.areaId && area.scope === 'global'
          )?.label
      )
    ).toEqual(['Account', 'Billing'])
  } finally {
    await registry.dispose()
  }
})

it('keeps empty fields editable and account deletion available through a disclosure', async () => {
  render(<AccountArea />)
  await screen.findByText(/Confirmation pending/i)
  expect(screen.queryByText('Phone number')).toBeNull()
  const details = screen.getByText('Delete account').closest('details')
  expect(details).not.toHaveAttribute('open')
  fireEvent.click(screen.getByText('Delete account'))
  expect(details).toHaveAttribute('open')
  expect(
    screen.getByRole('link', { name: /Review account deletion/ })
  ).toHaveAttribute('href', expect.stringMatching(/account#delete-account$/))
  fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  expect(screen.getByLabelText('Phone number')).toHaveValue('')
})

it('shows an existing deletion notice without expanding the disclosure manually', async () => {
  auth.user.value = { ...user, deletion_scheduled: true }
  render(<AccountArea />)
  await screen.findByText(/Confirmation pending/i)
  expect(screen.getByText('Delete account').closest('details')).toHaveAttribute(
    'open'
  )
  expect(screen.getByText(/scheduled for deletion/)).toBeVisible()
})

it('saves profile edits without dropping usage preferences or changing the login email', async () => {
  render(<AccountArea />)
  expect(await screen.findByText(/Confirmation pending/i)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Alicia' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('Alicia Chen')).toBeVisible()
  const update = request.mock.calls.find(([, init]) => init?.method === 'PUT')
  const body = JSON.parse(String(update?.[1]?.body))
  expect(body).toMatchObject({
    first_name: 'Alicia',
    github: 'alicechen',
    allow_pay_as_you_go: true,
  })
  expect(body).not.toHaveProperty('email')
})

it('waits for confirmation and preserves concurrent profile edits when changing paid usage', async () => {
  render(
    <>
      <AccountArea />
      <BillingArea />
    </>
  )
  await screen.findByText('INV-1')
  await screen.findByText(/Confirmation pending/i)
  const updates = () =>
    request.mock.calls.filter(([, init]) => init?.method === 'PUT')
  fireEvent.click(screen.getByRole('switch', { name: 'Pay-as-you-go usage' }))
  expect(updates()).toHaveLength(0)
  const profile = Promise.withResolvers<Response>()
  request.mockImplementationOnce(() => profile.promise)
  fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Alicia' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(updates()).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
  await act(async () => {
    profile.resolve(Response.json({ ...user, first_name: 'Alicia' }))
  })
  await waitFor(() => expect(updates()).toHaveLength(2))
  expect(JSON.parse(String(updates()[1][1]?.body))).toMatchObject({
    first_name: 'Alicia',
    allow_pay_as_you_go: false,
  })
  expect(
    screen.getByRole('switch', { name: 'Pay-as-you-go usage' })
  ).not.toBeChecked()
  expect(screen.getByText('Alicia Chen')).toBeVisible()
})

it('keeps a paid plan’s last card, totals credits, and pages invoices without exposing unsafe links', async () => {
  render(<BillingArea />)
  expect(await screen.findByText('$15.50')).toBeVisible()
  expect(await screen.findByText(/9209/)).toBeVisible()
  expect(await screen.findByText(/120 minutes/)).toBeVisible()
  expect(
    screen.getByRole('link', { name: /Cancel subscription/ })
  ).toHaveAttribute('href', expect.stringMatching(/\/account\/downgrade$/))
  expect(screen.getByRole('button', { name: /Remove card/ })).toBeDisabled()
  expect(await screen.findByText('INV-1')).toBeVisible()
  expect(screen.queryByRole('link', { name: /PDF/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Next invoices' }))
  expect(await screen.findByText('INV-2')).toBeVisible()
  expect(screen.queryByText('INV-1')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Previous invoices' }))
  expect(await screen.findByText('INV-1')).toBeVisible()
})

it('waits for membership, then lets an admin view personal invoices separately', async () => {
  organization.loading.value = true
  render(<BillingArea />)
  expect(request).not.toHaveBeenCalled()
  act(() => {
    organization.current.value = {
      id: 'team',
      name: 'Zoo team',
      role: 'admin',
      created_at: '',
      updated_at: '',
    }
    organization.loading.value = false
  })
  expect(await screen.findByText('ORG-1')).toBeVisible()
  expect(
    request.mock.calls.some(([url]) => String(url).includes('/user/payment/'))
  ).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Personal' }))
  expect(await screen.findByText('INV-1')).toBeVisible()
  expect(screen.queryByText('ORG-1')).toBeNull()
  expect(
    request.mock.calls.some(([url]) =>
      String(url).includes('/user/payment/methods')
    )
  ).toBe(false)
})

it('does not fall back to personal billing after a membership error', () => {
  organization.error.value = new Error('Network unavailable')
  render(<BillingArea />)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(organization.refresh).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

it('discards private account data when signing out during a request', async () => {
  const pending = Promise.withResolvers<Response>()
  request.mockImplementation(() => pending.promise)
  render(
    <>
      <AccountArea />
      <BillingArea />
    </>
  )
  await waitFor(() => expect(request).toHaveBeenCalled())
  act(() => {
    auth.isLoggedIn.value = false
  })
  await act(async () => {
    pending.resolve(Response.json({ items: [], total_due: 500 }))
  })
  expect(screen.queryByText(user.email!)).toBeNull()
  expect(screen.queryByText('$500.00')).toBeNull()
})
