import {
  verify,
  clickButton,
  fillField,
  seedDraft,
  specified,
  fillFactoryShipping,
  advanceToShipping,
  testProjects,
  projectQuote,
  cloudPart,
  openAssembly,
  assemblyResponse,
  mockCloudQuote,
  submittedParts,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'

it.each(['', 'calif'])(
  'commits the clicked state when filtering by "%s"',
  async (query) => {
    const user = userEvent.setup()
    const account = await projectQuote()
    seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    render(<JobFormView />)
    await advanceToShipping()
    const state = screen.getByRole('combobox', { name: 'State' })
    await user.click(state)
    if (query) await user.keyboard(query)
    await user.click(
      await screen.findByRole('option', { name: 'California (CA)' })
    )
    await user.tab()
    expect(account.draft.peek().delivery?.state).toBe('CA')
    expect(state).toHaveDisplayValue('California (CA)')
  }
)

it('selects a delivery state by name or abbreviation and validates phone and ZIP', async () => {
  const account = await projectQuote()
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  await advanceToShipping()
  const state = screen.getByRole('combobox', { name: 'State' })
  expect(state).toBeInvalid()
  const phone = screen.getByLabelText('Phone')
  fireEvent.change(state, { target: { value: 'Arizona' } })
  expect(screen.getByRole('option', { name: 'Arizona (AZ)' })).toBeVisible()
  fireEvent.keyDown(state, { key: 'Tab' })
  expect(state).toBeInvalid()
  fireEvent.change(state, { target: { value: 'AR' } })
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Arkansas (AR)')
  fireEvent.click(screen.getByRole('option', { name: 'Arkansas (AR)' }))
  expect(account.draft.peek().delivery?.state).toBe('AR')
  fillFactoryShipping()
  expect(state).toBeValid()
  const zipField = screen.getByLabelText<HTMLInputElement>('ZIP')
  fillField('ZIP', '')
  expect(zipField.validity.valueMissing).toBe(true)
  expect(zipField.validity.customError).toBe(false)
  fillField('ZIP', '1234')
  expect(zipField.validationMessage).toBe(
    'Please enter a valid US ZIP code, such as 12345 or 12345-6789.'
  )
  for (const zip of ['90210', '90210-1234', '902101234']) {
    fillField('ZIP', zip)
    expect(screen.getByLabelText('ZIP')).toBeValid()
  }
  fillField('Phone', 'invalid')
  expect(phone).toBeInvalid()
  fillField('Phone', '(202) 555-0100')
  expect(phone).toBeValid()
  fillField('Phone', '+44 20 7946 0100')
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(account.draft.peek().order?.delivery?.postal.state).toBe('CA')
})

it('offers saved and one-time addresses and saves a personal address only on request', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const { request } = mockCloudQuote(() => assemblyResponse(['pin.kcl']))
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum'],
    finishes: ['Anodized'],
    addresses: [
      {
        revision_id: 'saved',
        contact: {
          recipient: 'Person',
          company: 'Sample Co',
          phone: '2025550100',
        },
        postal: {
          street1: '100 Sample Street',
          street2: 'Suite 2',
          city: 'Example',
          state: 'CA',
          zip: '90001',
          country: 'US',
        },
      } as Awaited<ReturnType<typeof account.catalog>>['addresses'][number],
    ],
  })
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(openAssembly(projects)('pin.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Next: Shipping' }))
  expect(
    await screen.findByRole('radio', { name: 'Use a saved address' })
  ).toBeChecked()
  expect(
    screen.getByLabelText('Shipping address', { selector: 'select' })
  ).toHaveValue('saved')
  for (const line of [
    'Person',
    'Sample Co',
    '100 Sample Street',
    'Suite 2',
    'Example, CA 90001',
    'US',
    '2025550100',
  ]) {
    expect(screen.getByText(line)).toBeVisible()
  }
  fireEvent.click(screen.getByRole('radio', { name: 'Enter a new address' }))
  expect(screen.queryByText('Suite 2')).not.toBeInTheDocument()
  fillFactoryShipping()
  const save = screen.getByLabelText('Save this address for future jobs')
  expect(save).not.toBeChecked()
  fireEvent.click(save)
  clickButton('Next: Review')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  )
  await screen.findByText('Job job-5')
  const address = request.mock.calls.find(([url]) =>
    String(url).endsWith('/user/addresses')
  )
  expect(JSON.parse(String(address?.[1]?.body))).toMatchObject({
    is_saved: true,
    postal: { state: 'CA' },
  })
})

it('returns directly to Review with updated parts and the verified delivery', async () => {
  const account = await projectQuote()
  seedDraft(account, {
    parts: [specified(cloudPart('pin.kcl')), specified(cloudPart('shaft.kcl'))],
  })
  render(<JobFormView />)
  await advanceToShipping()
  fillFactoryShipping()
  fireEvent.click(screen.getByLabelText('Request expedited shipping'))
  clickButton('Next: Review')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Edit part details' })
  )
  clickButton('Edit pin.kcl')
  fillField('Quantity', '4')
  clickButton('Return to Review')
  expect(await screen.findByRole('alert')).toHaveTextContent(/save or cancel/i)
  clickButton('Update Part')
  clickButton('Return to Review')
  expect(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  expect(account.draft.peek().order).toMatchObject({
    parts: [{ specs: { quantity: 4 } }, { specs: { quantity: 3 } }],
    expedited: true,
    delivery: { contact: { recipient: 'Person' } },
  })
  expect(verify).toHaveBeenCalledOnce()
  clickButton('Edit shipping details')
  fillField('City', 'Another town')
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(verify).toHaveBeenCalledTimes(2)
})

it.each([
  { action: 'Edit shipping details', replacement: false },
  { action: 'Back', replacement: true },
  { action: 'Edit part details', replacement: false },
])(
  'allows manual entry via $action when the reviewed saved destination disappears',
  async ({ action, replacement }) => {
    const account = await projectQuote()
    const delivery: Awaited<
      ReturnType<typeof account.catalog>
    >['addresses'][number] = {
      id: 'card',
      revision_id: 'retired',
      label: 'Workshop',
      created_at: '2026-12-12',
      updated_at: '2026-12-12',
      can_manage: true,
      is_billing: false,
      is_default_shipping: true,
      is_saved: true,
      contact: { recipient: 'Person', phone: '2025550100' },
      postal: {
        street1: '100 Sample Street',
        street2: '',
        city: 'Example',
        state: 'CA',
        zip: '90001',
        country: 'US',
      },
    }
    const catalog = { materials: ['Aluminum'], finishes: ['Anodized'] }
    vi.mocked(account.catalog)
      .mockResolvedValueOnce({ ...catalog, addresses: [delivery] })
      .mockResolvedValue({
        ...catalog,
        addresses: replacement ? [{ ...delivery, revision_id: 'other' }] : [],
      })
    seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    const view = render(<JobFormView />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Next: Shipping' })
    )
    clickButton('Next: Review')
    await screen.findByRole('button', { name: 'Edit shipping details' })
    if (action === 'Edit part details') {
      clickButton(action)
      expect(
        screen.getByRole('button', { name: 'Return to Review' })
      ).toBeEnabled()
    }
    view.unmount()
    render(<JobFormView />)
    if (action === 'Edit part details') await advanceToShipping()
    else fireEvent.click(await screen.findByRole('button', { name: action }))
    expect(await screen.findByLabelText('Recipient')).toBeVisible()
    expect(
      screen.queryByLabelText('Shipping address', { selector: 'select' })
    ).toBeNull()
    fillFactoryShipping()
    clickButton('Next: Review')
    await screen.findByRole('button', { name: 'Confirm and submit' })
    expect(account.draft.peek().order?.delivery?.revision_id).toBeUndefined()
  }
)

it.each(['expedited', 'recipient', 'city'])(
  'reuses a created address on retry only for unchanged delivery: $0',
  async (field) => {
    const projects = testProjects()
    const account = await projectQuote(projects, () => 'save')
    const project = () => assemblyResponse(['pin.kcl'])
    const { request } = mockCloudQuote(project)
    seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    render(openAssembly(projects)('pin.kcl'))
    await advanceToShipping()
    fillFactoryShipping()
    fireEvent.click(screen.getByLabelText('Save this address for future jobs'))
    clickButton('Next: Review')
    request
      .mockResolvedValueOnce(project())
      .mockResolvedValueOnce(
        Response.json({ id: 'saved', revision_id: 'created' }, { status: 201 })
      )
      .mockResolvedValueOnce(
        Response.json({ message: 'Please retry' }, { status: 422 })
      )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm and submit' })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Please retry')
    clickButton('Edit shipping details')
    if (field === 'expedited')
      fireEvent.click(screen.getByLabelText('Request expedited shipping'))
    else fillField(field === 'recipient' ? 'Recipient' : 'City', 'Changed')
    clickButton('Next: Review')
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm and submit' })
    )
    await screen.findByText('Job job-5')
    const writes = request.mock.calls.filter(([url]) =>
      String(url).endsWith('/user/addresses')
    )
    expect(writes).toHaveLength(field === 'expedited' ? 1 : 2)
    expect(
      await submittedParts(
        request.mock.calls
          .filter(([url]) => String(url).endsWith('/factory/jobs'))
          .slice(1)
      )
    ).toMatchObject({
      shipping_address_revision_id:
        field === 'expedited' ? 'created' : 'saved-address',
    })
  }
)

it('blocks unverified addresses and allows a retry without submitting a job', async () => {
  const account = await projectQuote()
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  await advanceToShipping()
  fillFactoryShipping()
  verify.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
    status: 'invalid',
    code: 'invalid',
    message: 'Check the street.',
    errors: [],
  })
  for (const [message, rejected] of [
    [/temporarily unavailable/, false],
    [/Check the street/, true],
  ] as const) {
    clickButton('Next: Review')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(alert.textContent?.includes('Check your shipping address')).toBe(
      rejected
    )
    expect(screen.getByLabelText('Street address')).toHaveValue(
      '100 Sample Street'
    )
    expect(alert).toHaveFocus()
    expect(account.draft.peek().order).toBeUndefined()
  }
  clickButton('Next: Review')
  expect(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  expect(verify).toHaveBeenCalledTimes(3)
})

it('checks saved addresses and only reviews an explicitly accepted correction without its old revision', async () => {
  const account = await projectQuote()
  const contact = { recipient: 'Person', phone: '2025550100' }
  const postal = {
    street1: '100 Sample Street',
    street2: '',
    city: 'Example',
    state: 'CA',
    zip: '90001',
    country: 'US' as const,
  }
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum'],
    finishes: ['Anodized'],
    addresses: [
      {
        revision_id: 'saved',
        contact,
        postal,
      } as Awaited<ReturnType<typeof account.catalog>>['addresses'][number],
    ],
  })
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Next: Shipping' }))
  const suggested = { ...postal, street1: '100 SAMPLE ST' }
  verify.mockResolvedValue({ status: 'verified', postal: suggested })
  clickButton('Next: Review')
  expect(await screen.findByRole('dialog')).toHaveTextContent('100 SAMPLE ST')
  expect(account.draft.peek().order).toBeUndefined()
  clickButton('Edit address')
  expect(await screen.findByLabelText('Street address')).toHaveValue(
    postal.street1
  )
  fireEvent.click(screen.getByRole('radio', { name: 'Use a saved address' }))
  clickButton('Next: Review')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Use suggested address' })
  )
  expect(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  const delivery = account.draft.peek().order?.delivery
  expect(delivery).toMatchObject({ contact, postal: suggested })
  expect(delivery?.revision_id).toBeUndefined()
  expect(delivery?.saveAddress).not.toBe(true)
  clickButton('Edit shipping details')
  expect(await screen.findByLabelText('Street address')).toHaveValue(
    suggested.street1
  )
})

it('shares one verification request and ignores a late answer after replacing the draft', async () => {
  const account = await projectQuote()
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  await advanceToShipping()
  fillFactoryShipping()
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof verify>>>()
  verify.mockReturnValueOnce(pending.promise)
  const second = within(render(<JobFormView />).container)
  const buttons = await screen.findAllByRole('button', { name: 'Next: Review' })
  await second.findByRole('button', { name: 'Next: Review' })
  fireEvent.click(buttons[0])
  const blocked = second.getByRole('button', { name: 'Verifying address…' })
  expect(blocked).toBeDisabled()
  fireEvent.click(blocked)
  expect(verify).toHaveBeenCalledOnce()
  act(() => seedDraft(account, {}))
  await act(async () =>
    pending.resolve({
      status: 'verified',
      postal: {
        country: 'US',
        street1: 'Corrected',
        city: 'Example',
        state: 'CA',
        zip: '90210',
      },
    })
  )
  expect(account.draft.peek()).toEqual({})
  expect(account.pending.peek()).toBe(false)
  expect(screen.queryByRole('dialog')).toBeNull()
})
