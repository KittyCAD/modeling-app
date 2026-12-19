import { signal } from '@preact/signals-core'
import type { UserOrgInfo, UserResponse } from '@kittycad/lib'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { Registry } from 'plankton'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountArea, BillingArea } from '@src/lib/account/AccountAreas'
import account from '@src/lib/account/registry'
import {
  clearSessionExpiredNotice,
  sessionExpiredNotice,
} from '@src/lib/sessionExpired'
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
const member: UserOrgInfo = {
  id: 'team',
  name: 'Acme',
  role: 'member',
  created_at: '',
  updated_at: '',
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
const request = vi.fn<typeof fetch>()
const bundleOverview = vi.fn(async () => Response.json({ prepaid: false }))
beforeEach(() => {
  bundleOverview.mockReset()
  auth.user.value = user
  auth.token.value = 'test'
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
    if (pathname === '/user' && init?.method === 'GET') {
      return Response.json(auth.user.peek())
    }
    if (pathname === '/user' && init?.method === 'PUT') {
      return Response.json({
        ...auth.user.peek(),
        ...JSON.parse(String(init.body)),
      })
    }
    if (pathname === '/user/billing/bundles') return bundleOverview()
    if (pathname.endsWith('/subscriptions'))
      return Response.json({
        modeling_app: {
          name: organization.current.value ? 'team' : 'pro',
          monthly_pay_as_you_go_api_credits: 7200,
          price: { type: 'flat', price: 50, interval: 'month' },
        },
      })
    if (pathname.endsWith('/balance'))
      return Response.json({
        monthly_api_credits_remaining: 125,
        stable_api_credits_remaining: 30,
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
  clearSessionExpiredNotice()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function billingSection(name: string) {
  return within(screen.getByRole('region', { name }))
}

function userWrites() {
  return request.mock.calls
    .filter(
      ([url, init]) =>
        new URL(String(url)).pathname === '/user' && init?.method !== 'GET'
    )
    .map(([, init]) => ({
      method: init?.method,
      body: JSON.parse(String(init?.body)),
    }))
}

async function editProfile() {
  render(<AccountArea />)
  await screen.findByText(/Confirmation pending/i)
  fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
}

function saveProfile() {
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
}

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

it('merges edits with the latest server profile without writing billing settings', async () => {
  await editProfile()
  request.mockResolvedValueOnce(
    Response.json({
      ...user,
      last_name: 'Li',
      phone: '+12125550123',
      allow_pay_as_you_go: false,
    })
  )
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: ' Alicia ' },
  })
  saveProfile()
  expect(await screen.findByText('Alicia Li')).toBeVisible()
  expect(userWrites()).toEqual([
    {
      method: 'PUT',
      body: {
        first_name: 'Alicia',
        last_name: 'Li',
        phone: '+12125550123',
        github: 'alicechen',
        image: '',
      },
    },
  ])
  expect(request).toHaveBeenCalledWith(
    expect.stringMatching(/\/user$/),
    expect.objectContaining({
      credentials: 'include',
      headers: expect.objectContaining({ Authorization: 'Bearer test' }),
    })
  )
})

it('keeps the display name and organization separate from personal details', async () => {
  auth.user.value = {
    ...user,
    name: 'Alice de Chen',
    first_name: undefined,
    last_name: undefined,
    company: 'Personal',
  }
  organization.current.value = member
  await editProfile()
  expect(screen.getByText('Alice de Chen')).toBeVisible()
  expect(screen.getByLabelText('First name')).toHaveValue('')
  expect(screen.getByLabelText('Last name')).toHaveValue('')
  expect(screen.getByLabelText('Company')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('GitHub'), { target: { value: '' } })
  saveProfile()
  await screen.findByRole('button', { name: 'Edit details' })
  expect(userWrites()).toEqual([
    { method: 'PUT', body: { github: '', company: 'Personal', image: '' } },
  ])
  expect(auth.user.peek()).toMatchObject({
    name: 'Alice de Chen',
    company: 'Personal',
  })
})

it('uses the web session without a token and does not retry a rejected update', async () => {
  auth.token.value = ''
  await editProfile()
  request
    .mockResolvedValueOnce(Response.json(user))
    .mockResolvedValueOnce(new Response(null, { status: 405 }))
  fireEvent.change(screen.getByLabelText('Last name'), {
    target: { value: '' },
  })
  saveProfile()
  expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP 405/)
  expect(userWrites()).toEqual([
    {
      method: 'PUT',
      body: {
        first_name: 'Alice',
        last_name: '',
        github: 'alicechen',
        image: '',
      },
    },
  ])
  const put = request.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(put?.[1]?.credentials).toBe('include')
  expect(new Headers(put?.[1]?.headers).has('Authorization')).toBe(false)
  expect(auth.send).not.toHaveBeenCalled()
})

it('skips saving when edits are reverted and another client has changed the profile', async () => {
  await editProfile()
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Al' },
  })
  act(() => {
    auth.user.value = { ...user, first_name: 'Alicia' }
  })
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Alice' },
  })
  saveProfile()
  await screen.findByRole('button', { name: 'Edit details' })
  expect(userWrites()).toEqual([])
  expect(screen.getByText('Alicia Chen')).toBeVisible()
})

it.each([{ id: user.id }, { ...user, id: 'bob' }])(
  'rejects an incomplete or mismatched user response ($id)',
  async (response) => {
    await editProfile()
    request
      .mockResolvedValueOnce(Response.json(user))
      .mockResolvedValueOnce(Response.json(response))
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Alicia' },
    })
    saveProfile()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not save/)
    expect(auth.send).not.toHaveBeenCalled()
  }
)

it('waits for billing mode and hides pay-as-you-go after switching to prepaid', async () => {
  const pending = Promise.withResolvers<Response>()
  bundleOverview.mockReturnValueOnce(pending.promise)
  render(<BillingArea />)
  const plan = billingSection('Your plan')
  expect(await plan.findByText('Pro')).toBeVisible()
  expect(plan.getByText(/Loading billing mode/)).toBeVisible()
  expect(plan.queryByRole('switch')).toBeNull()

  pending.resolve(Response.json({ prepaid: false }))
  expect(await plan.findByRole('switch')).toBeVisible()
  bundleOverview.mockResolvedValueOnce(Response.json({ prepaid: true }))
  fireEvent.click(plan.getByRole('button', { name: /Refresh/ }))
  await waitFor(() =>
    expect(plan.queryByText(/Loading billing mode/)).toBeNull()
  )
  expect(plan.queryByText('Pay-as-you-go usage')).toBeNull()
  expect(plan.queryByRole('switch')).toBeNull()
  expect(await screen.findByText('$15.50')).toBeVisible()
})

it('keeps pay-as-you-go hidden until a failed billing mode check succeeds', async () => {
  bundleOverview.mockResolvedValueOnce(new Response(null, { status: 503 }))
  render(<BillingArea />)
  const plan = billingSection('Your plan')
  expect(await plan.findByRole('alert')).toHaveTextContent(/billing mode/)
  expect(plan.queryByRole('switch')).toBeNull()
  fireEvent.click(plan.getByRole('button', { name: 'Try again' }))
  expect(await plan.findByRole('switch')).toBeChecked()
})

it.each([403, 404])(
  'keeps pay-as-you-go when bundles are unavailable (%i)',
  async (status) => {
    bundleOverview.mockResolvedValueOnce(new Response(null, { status }))
    render(<BillingArea />)
    expect(
      await screen.findByRole('switch', { name: 'Pay-as-you-go usage' })
    ).toBeChecked()
  }
)

it('waits for confirmation and preserves concurrent profile edits when changing paid usage', async () => {
  render(
    <>
      <AccountArea />
      <BillingArea />
    </>
  )
  await screen.findByText('INV-1')
  await screen.findByText(/Confirmation pending/i)
  fireEvent.click(screen.getByRole('switch', { name: 'Pay-as-you-go usage' }))
  expect(userWrites()).toHaveLength(0)
  const profile = Promise.withResolvers<Response>()
  request
    .mockResolvedValueOnce(Response.json(user))
    .mockImplementationOnce(() => profile.promise)
  fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Alicia' },
  })
  saveProfile()
  await waitFor(() => expect(userWrites()).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
  expect(userWrites()).toHaveLength(1)
  await act(async () => {
    profile.resolve(Response.json({ ...user, first_name: 'Alicia' }))
  })
  expect(userWrites()).toEqual([
    {
      method: 'PUT',
      body: {
        first_name: 'Alicia',
        last_name: 'Chen',
        github: 'alicechen',
        image: '',
      },
    },
    {
      method: 'PUT',
      body: {
        first_name: 'Alicia',
        last_name: 'Chen',
        github: 'alicechen',
        image: '',
        allow_pay_as_you_go: false,
      },
    },
  ])
  expect(
    screen.getByRole('switch', { name: 'Pay-as-you-go usage' })
  ).not.toBeChecked()
  expect(screen.getByText('Alicia Chen')).toBeVisible()
})

it.each(['signing out', 'switching accounts', 'changing tokens'])(
  'discards a pending save and skips queued edits after %s',
  async (change) => {
    render(<BillingArea />)
    await screen.findByText('INV-1')
    await editProfile()
    const profile = Promise.withResolvers<Response>()
    request
      .mockResolvedValueOnce(Response.json(user))
      .mockImplementationOnce(() => profile.promise)
    fireEvent.change(screen.getByLabelText('First name'), {
      target: { value: 'Alicia' },
    })
    saveProfile()
    await waitFor(() => expect(userWrites()).toHaveLength(1))
    fireEvent.click(screen.getByRole('switch', { name: 'Pay-as-you-go usage' }))
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await act(async () => {
      if (change === 'signing out') {
        auth.isLoggedIn.value = false
      } else if (change === 'switching accounts') {
        auth.user.value = { ...user, id: 'bob' }
      } else {
        auth.token.value = 'new token'
      }
      profile.resolve(Response.json({ ...user, first_name: 'Alicia' }))
    })
    expect(userWrites()).toHaveLength(1)
    expect(auth.send).not.toHaveBeenCalled()
  }
)

it('does not sign the user back out when the previous session returns a late 401', async () => {
  await editProfile()
  const profile = Promise.withResolvers<Response>()
  request
    .mockResolvedValueOnce(Response.json(user))
    .mockImplementationOnce(() => profile.promise)
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Alicia' },
  })
  saveProfile()
  await waitFor(() => expect(userWrites()).toHaveLength(1))
  act(() => {
    auth.isLoggedIn.value = false
  })
  act(() => {
    auth.isLoggedIn.value = true
  })
  await act(async () => {
    profile.resolve(new Response(null, { status: 401 }))
  })
  expect(sessionExpiredNotice.peek()).toBeUndefined()
})

it('keeps a paid plan’s last card, totals credits, and pages invoices without exposing unsafe links', async () => {
  render(<BillingArea />)
  expect(await screen.findByText('$15.50')).toBeVisible()
  expect(screen.getByText('155 API credits')).toBeVisible()
  expect(screen.getByRole('link', { name: /Manage plan/ })).toBeVisible()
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

it.each([
  { monthly: 2, oneTime: 3, charges: 25, showNote: true },
  { monthly: 0, oneTime: 5, charges: 25, showNote: true },
  { monthly: 5, oneTime: 0, charges: 25, showNote: true },
  { monthly: 0, oneTime: 0, charges: 25, showNote: false },
  { monthly: 5, oneTime: 0, charges: 0, showNote: false },
  { monthly: 0, oneTime: 0, charges: 0, showNote: false },
  { monthly: undefined, oneTime: 5, charges: 25, showNote: false },
  { monthly: 5, oneTime: 0, charges: undefined, showNote: false },
])(
  'explains the balance with $monthly monthly credits, $oneTime one-time credits and $charges in recorded charges',
  async ({ monthly, oneTime, charges, showNote }) => {
    const respond = request.getMockImplementation()!
    request.mockImplementation(async (url, init) => {
      if (!new URL(String(url)).pathname.endsWith('/balance'))
        return respond(url, init)
      return Response.json({
        monthly_api_credits_remaining_monetary_value: monthly,
        stable_api_credits_remaining_monetary_value: oneTime,
        total_due: charges,
      })
    })
    render(<BillingArea />)
    const balance = billingSection('Balance')
    await balance.findByText('Recorded charges')
    expect(balance.getByText(/after credits already applied/)).toBeVisible()
    const note = balance.queryByText(/you still have usage credits available/i)
    if (showNote) {
      expect(note).toBeVisible()
      expect(
        balance.getByText(/earlier usage or unpaid invoices/)
      ).toBeVisible()
      expect(balance.getByText('$25.00')).toBeVisible()
    } else {
      expect(note).toBeNull()
    }
  }
)

it('lets a member remove a personal card while the organization has a paid plan', async () => {
  organization.current.value = member
  render(<BillingArea />)
  const plan = billingSection('Organization billing')
  expect(await plan.findByText('Team')).toBeVisible()
  expect(plan.getByText(/Only admins.*Acme/)).toBeVisible()
  expect(screen.queryByRole('link', { name: /Manage plan/ })).toBeNull()
  expect(screen.queryByRole('link', { name: /Cancel subscription/ })).toBeNull()
  const balance = billingSection('Organization balance')
  expect(await balance.findByText('$15.50')).toBeVisible()
  const personal = billingSection('Personal billing')
  expect(bundleOverview).not.toHaveBeenCalled()
  expect(
    personal.getByRole('switch', { name: 'Pay-as-you-go usage' })
  ).toBeChecked()
  const invoices = billingSection('Personal invoices')
  expect(await invoices.findByText('INV-1')).toBeVisible()
  expect(screen.queryByRole('group', { name: 'Invoice account' })).toBeNull()

  const cards = billingSection('Personal payment methods')
  const remove = await cards.findByRole('button', { name: /Remove card/ })
  expect(remove).toBeEnabled()
  fireEvent.click(remove)
  expect(request.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(
    false
  )
  request.mockResolvedValueOnce(new Response(null, { status: 204 }))
  request.mockResolvedValueOnce(Response.json({ items: [] }))
  fireEvent.click(cards.getByRole('button', { name: 'Confirm removal' }))
  expect(await cards.findByText('No saved payment methods.')).toBeVisible()
  expect(request).toHaveBeenCalledWith(
    expect.stringMatching(/\/user\/payment\/methods\/card$/),
    expect.objectContaining({ method: 'DELETE' })
  )
  expect(
    request.mock.calls.some(([url]) => String(url).includes('/org/'))
  ).toBe(false)
})

it.each([
  { role: 'member', canRemove: true },
  { role: 'admin', canRemove: false },
] as const)(
  'sets card removal availability for the $role role when the organization plan fails to load',
  async ({ role, canRemove }) => {
    organization.current.value = { ...member, role }
    const respond = request.getMockImplementation()!
    request.mockImplementation((url, init) =>
      String(url).endsWith('/subscriptions')
        ? Promise.resolve(new Response(null, { status: 503 }))
        : respond(url, init)
    )
    render(<BillingArea />)
    expect(await screen.findByText(/Unable to load subscription/)).toBeVisible()
    const remove = await screen.findByRole('button', { name: /Remove card/ })
    if (canRemove) expect(remove).toBeEnabled()
    else expect(remove).toBeDisabled()
  }
)

it.each([
  'Cannot delete the only payment method for a paid plan.',
  'Cannot delete a payment method with an unpaid balance or outstanding invoices.',
])(
  'explains why a member cannot remove a personal card: %s',
  async (message) => {
    organization.current.value = member
    render(<BillingArea />)
    await screen.findByText('Team')
    fireEvent.click(await screen.findByRole('button', { name: /Remove card/ }))
    request.mockResolvedValueOnce(Response.json({ message }, { status: 400 }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByText(/9209/)).toBeVisible()
  }
)

it('waits for membership, then lets an admin view personal invoices separately', async () => {
  organization.loading.value = true
  render(<BillingArea />)
  expect(request).not.toHaveBeenCalled()
  act(() => {
    organization.current.value = { ...member, role: 'admin' }
    organization.loading.value = false
  })
  expect(
    await billingSection('Organization invoices').findByText('ORG-1')
  ).toBeVisible()
  expect(screen.getByRole('link', { name: /Manage plan/ })).toBeVisible()
  expect(
    screen.getByRole('link', { name: /Cancel subscription/ })
  ).toBeVisible()
  const cards = billingSection('Organization payment methods')
  expect(cards.getByRole('button', { name: /Remove card/ })).toBeDisabled()
  const personal = billingSection('Personal billing')
  expect(bundleOverview).not.toHaveBeenCalled()
  expect(
    personal.getByRole('switch', { name: 'Pay-as-you-go usage' })
  ).toBeChecked()
  expect(
    request.mock.calls.some(([url]) => String(url).includes('/user/payment/'))
  ).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Personal' }))
  expect(
    await billingSection('Personal invoices').findByText('INV-1')
  ).toBeVisible()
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

it('does not replace a profile when the fresh read belongs to another account', async () => {
  await editProfile()
  request.mockResolvedValueOnce(Response.json({ ...user, id: 'bob' }))
  fireEvent.change(screen.getByLabelText('First name'), {
    target: { value: 'Alicia' },
  })
  saveProfile()
  await screen.findByRole('alert')
  expect(userWrites()).toEqual([])
})

it('keeps edits and shows the validation message and request reference', async () => {
  await editProfile()
  request
    .mockResolvedValueOnce(Response.json(user))
    .mockResolvedValueOnce(
      Response.json(
        { message: 'Username is already in use', request_id: 'req-123' },
        { status: 400 }
      )
    )
  fireEvent.change(screen.getByLabelText('Username'), {
    target: { value: 'taken' },
  })
  saveProfile()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /Username is already in use.*HTTP 400.*req-123/
  )
  expect(screen.getByLabelText('Username')).toHaveValue('taken')
  expect(auth.send).not.toHaveBeenCalled()
})

it('labels the profile region without repeating the Area heading', async () => {
  render(<AccountArea />)
  await screen.findByText(/Confirmation pending/i)
  const details = billingSection('Account details')
  expect(details.getByRole('button', { name: 'Edit details' })).toBeVisible()
  expect(details.queryByRole('heading', { name: 'Account details' })).toBeNull()
})

it('keeps fully discounted invoices available for download', async () => {
  const respond = request.getMockImplementation()!
  request.mockImplementation((url, init) =>
    new URL(String(url)).pathname.endsWith('/payment/invoices')
      ? Promise.resolve(
          Response.json({
            items: [
              {
                number: 'FREE-1',
                created_at: '2026-01-01',
                total: 0,
                currency: 'usd',
                pdf: 'https://example.org/free.pdf',
              },
            ],
          })
        )
      : respond(url, init)
  )
  render(<BillingArea />)
  expect(await screen.findByText('FREE-1')).toBeVisible()
  expect(screen.getByRole('link', { name: /PDF/ })).toHaveAttribute(
    'href',
    'https://example.org/free.pdf'
  )
})

it.each(['consent', 'card'])(
  'ignores a late %s failure after switching accounts',
  async (kind) => {
    organization.current.value = member
    render(kind === 'card' ? <BillingArea /> : <AccountArea />)
    if (kind === 'card') {
      fireEvent.click(
        await screen.findByRole('button', { name: /Remove card/ })
      )
    } else {
      await screen.findByText(/Confirmation pending/)
    }
    const pending = Promise.withResolvers<Response>()
    request.mockImplementationOnce(() => pending.promise)
    fireEvent.click(
      kind === 'card'
        ? screen.getByRole('button', { name: 'Confirm removal' })
        : screen.getByRole('checkbox')
    )
    const signal = request.mock.calls.at(-1)?.[1]?.signal
    expect(signal?.aborted).toBe(false)
    await act(async () => {
      auth.user.value = { ...user, id: 'bob' }
      pending.resolve(new Response(null, { status: 401 }))
    })
    expect(signal?.aborted).toBe(true)
    expect(sessionExpiredNotice.peek()).toBeUndefined()
  }
)

it('refreshes email consent in both Account Areas after opting out', async () => {
  render(
    <>
      <AccountArea />
      <AccountArea />
    </>
  )
  const boxes = await screen.findAllByRole('checkbox')
  expect(boxes).toHaveLength(2)
  request.mockResolvedValueOnce(new Response(null, { status: 204 }))
  for (let n = 0; n < 2; n++)
    request.mockResolvedValueOnce(
      Response.json({ status: 'declined', is_subscribed: false })
    )
  fireEvent.click(boxes[0])
  await waitFor(() =>
    expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(2)
  )
})

it('removes a deleted card from both Billing Areas', async () => {
  organization.current.value = member
  render(
    <>
      <BillingArea />
      <BillingArea />
    </>
  )
  const buttons = await screen.findAllByRole('button', { name: /Remove card/ })
  expect(buttons).toHaveLength(2)
  fireEvent.click(buttons[0])
  request
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }))
  await waitFor(() =>
    expect(screen.getAllByText('No saved payment methods.')).toHaveLength(2)
  )
})
