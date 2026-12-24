import {
  checkBodies,
  mockCloudQuote,
  clickButton,
  fillField,
  chooseSupportingPdf,
  chooseModel,
  seedDraft,
  specified,
  fillFactoryShipping,
  advanceToShipping,
  testProjects,
  projectQuote,
  cloudPart,
  openAssembly,
  assemblyResponse,
  cloudProjectId,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'
import { partsOf, pendingPartsOf } from '@src/lib/manufacturing/draft'

it('never presents a historical cloud version as a local model for a new quote', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const opening = projects.openProject({
    contents: {
      name: 'Assembly',
      path: '/versions/save-1',
      children: [
        { name: 'main.kcl', path: '/versions/save-1/main.kcl', children: null },
      ],
    },
    metadata: { title: 'Assembly', readWriteAccess: false },
    version: {
      origin: { type: 'cloud', projectId: cloudProjectId },
      versionId: 'save-1',
      label: 'saved',
      signal: new AbortController().signal,
      caseSensitive: true,
    },
  })
  render(<JobFormView binding={{ opening }} />)
  await waitFor(() =>
    expect(screen.queryByText(/Loading Zoo Manufacturing options/)).toBeNull()
  )
  expect(screen.queryByText('Local')).toBeNull()
  expect(screen.queryByRole('option', { name: 'main.kcl' })).toBeNull()
  expect(screen.getByText(/open the latest version/i)).toBeVisible()
  expect(account.draft.peek()).toEqual({})
  expect(checkBodies).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens each part in an empty card and only commits explicitly added models', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const files = [
    'pin.kcl',
    'bracket.kcl',
    'spacer.kcl',
    'dimension.pdf',
    'pin.step',
  ]
  const area = openAssembly(projects, { files })
  const request = vi.fn<typeof fetch>(async () => assemblyResponse(files))
  vi.stubGlobal('fetch', request)
  render(area('pin.kcl'))
  const picker = () => screen.getByRole('combobox', { name: 'Project Files' })
  const choose = (entry: string) =>
    fireEvent.change(picker(), { target: { value: entry } })
  const next = () => screen.getByRole('button', { name: 'Next: Shipping' })
  const add = await screen.findByRole('button', { name: 'Add a Part' })
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  fireEvent.click(add)
  expect(add).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(
    await screen.findByRole('combobox', { name: 'Project Files' })
  ).toHaveValue('')
  expect(screen.getByRole('option', { name: 'pin.step' })).toBeEnabled()
  expect(screen.queryByLabelText('Material')).toBeNull()
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  expect(next()).toBeEnabled()
  expect(request).not.toHaveBeenCalled()
  expect(partsOf(account.draft.peek())).toHaveLength(0)

  choose('pin.kcl')
  await screen.findByLabelText('Material')
  expect(screen.queryByRole('button', { name: 'Edit pin.kcl' })).toBeNull()
  expect(partsOf(account.draft.peek())).toHaveLength(0)
  expect(next()).toBeEnabled()
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '3')
  fillField('Notes (optional)', 'Deburr edges')
  fireEvent.click(chooseSupportingPdf('dimension.pdf'))
  clickButton('Done')
  const first = await screen.findByRole('button', { name: 'Edit pin.kcl' })
  expect(first).toBeVisible()
  expect(first.closest('li')).toHaveTextContent('Deburr edges')
  expect(first.closest('li')).toHaveTextContent('dimension.pdf')
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  clickButton('Add a Part')
  expect(picker()).toHaveFocus()
  clickButton('Cancel')
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  clickButton('Add a Part')
  expect(picker()).toHaveValue('')
  expect(screen.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
  expect(screen.getByRole('option', { name: 'bracket.kcl' })).toBeEnabled()
  expect(screen.queryByLabelText('Material')).toBeNull()

  choose('bracket.kcl')
  await screen.findByLabelText('Material')
  clickButton('Next: Shipping')
  expect(screen.getByLabelText('Material')).toHaveFocus()
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  clickButton('Done')
  await screen.findByRole('button', { name: 'Edit bracket.kcl' })

  clickButton('Edit pin.kcl')
  expect(await screen.findByLabelText('Quantity')).toHaveValue(3)
  expect(first.closest('li')).toContainElement(
    screen.getByLabelText('Quantity')
  )
  expect(first.closest('li')).toContainElement(
    screen.getByRole('button', { name: 'Update Part' })
  )
  expect(screen.getAllByText('pin.kcl')).toHaveLength(1)
  expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr edges')
  fillField('Quantity', '7')
  clickButton('Next: Shipping')
  expect(await screen.findByRole('alert')).toHaveTextContent(/save or cancel/i)
  clickButton('Edit bracket.kcl')
  expect(await screen.findByRole('dialog')).toHaveTextContent('pin.kcl')
  const keep = screen.getByRole('button', { name: 'Keep editing' })
  await waitFor(() => expect(keep).toHaveFocus())
  fireEvent.click(keep)
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)
  clickButton('Edit bracket.kcl')
  clickButton('Save and continue')
  expect(screen.getByLabelText('Quantity')).toHaveValue(1)
  clickButton('Edit pin.kcl')
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)

  await advanceToShipping()
  expect(screen.getAllByLabelText('Recipient')).toHaveLength(1)
  expect(screen.queryByLabelText('Quantity')).toBeNull()
  fillFactoryShipping()
  fireEvent.click(screen.getByLabelText('Request expedited shipping'))
  clickButton('Back')
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /1\s*Parts/
  )
  clickButton('Remove bracket.kcl')
  clickButton('Add a Part')
  expect(screen.queryByRole('button', { name: 'Edit bracket.kcl' })).toBeNull()
  expect(screen.getByRole('option', { name: 'bracket.kcl' })).toBeEnabled()
  expect(screen.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
  choose('spacer.kcl')
  await screen.findByLabelText('Material')
  clickButton('Next: Shipping')
  clickButton('Cancel')
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Edit spacer.kcl' })).toBeNull()
  expect(await advanceToShipping()).toHaveValue('Person')
  expect(screen.getByLabelText('Request expedited shipping')).toBeChecked()
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
})

it('keeps a timed-out KCL part editable and clears its warning on a successful retry', async () => {
  const projects = testProjects()
  await projectQuote(projects)
  const entry = 'pin.kcl'
  const files = [entry]
  mockCloudQuote(() => assemblyResponse(files))
  const modelWarning = { reason: 'unavailable', fingerprint: 'save' } as const
  checkBodies
    .mockResolvedValueOnce(new Map([[entry, { helpers: [], modelWarning }]]))
    .mockResolvedValueOnce(new Map([[entry, { helpers: [] }]]))
  render(openAssembly(projects, { files })(entry))
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel(entry)
  expect(await screen.findByText('Unable to verify this model')).toBeVisible()
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '9')
  expect(screen.getByRole('button', { name: 'Done' })).toBeEnabled()
  clickButton('Retry')
  expect(await screen.findByLabelText('Quantity')).toHaveValue(9)
  expect(screen.queryByText('Unable to verify this model')).toBeNull()
})

it('shows advisories on both matching cards and preserves specs through a STEP retry', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const entry = 'PIN.STP'
  const files = ['pin.kcl', entry]
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  mockCloudQuote(() => assemblyResponse(files))
  for (const reason of ['unavailable', 'unverified'] as const) {
    checkBodies.mockResolvedValueOnce(
      new Map([
        [entry, { helpers: [], modelWarning: { reason, fingerprint: 'save' } }],
      ])
    )
  }
  render(openAssembly(projects, { files })(entry))
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel(entry)
  await screen.findByLabelText('Material')
  expect(screen.getAllByText('Possible duplicate part')).toHaveLength(2)
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '9')
  clickButton('Retry')
  expect(await screen.findByLabelText('Quantity')).toHaveValue(9)
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  const icon = screen.getByRole('img', { name: 'Unverified STEP model' })
  fireEvent.click(icon)
  expect(icon).toBeVisible()
  expect(screen.getByText('Unable to verify this model')).not.toBeVisible()
  fireEvent.click(icon)
  clickButton('Done')
  expect(
    await screen.findByRole('button', { name: 'Edit PIN.STP' })
  ).toBeVisible()
  expect(screen.getByText('Unable to verify this model')).toBeVisible()
  expect(screen.getAllByText('Possible duplicate part')).toHaveLength(2)
  expect(partsOf(account.draft.peek()).map((part) => part.entry)).toEqual(files)
  clickButton('Remove pin.kcl')
  expect(screen.queryByText('Possible duplicate part')).toBeNull()
  expect(await advanceToShipping()).toBeVisible()
})

it.each(['Cancel', 'Done'])(
  'keeps incomplete cards in insertion order and focuses the first missing field before %s',
  async (action) => {
    const projects = testProjects()
    const account = await projectQuote(projects)
    const files = ['pin.kcl', 'bracket.kcl']
    const area = openAssembly(projects, { files })
    const response = Promise.withResolvers<Response>()
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>(async () => assemblyResponse(files))
        .mockReturnValueOnce(response.promise)
    )
    render(area('pin.kcl'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('pin.kcl')
    expect(await screen.findByText('Analyzing…')).toBeVisible()
    clickButton('Add a Part')
    expect(screen.queryByRole('button', { name: 'Add a Part' })).toBeNull()
    const second = within(screen.getByRole('form', { name: 'New part' }))
    expect(second.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
    await act(async () => response.resolve(assemblyResponse(files)))
    const first = within(await screen.findByRole('form', { name: 'pin.kcl' }))
    await first.findByLabelText('Material')
    fillField('Material', 'Aluminum', first)
    fireEvent.click(
      first
        .getByLabelText('Material')
        .closest('details')!
        .querySelector('summary')!
    )
    await chooseModel('bracket.kcl', second)
    await second.findByLabelText('Material')
    fillField('Material', 'Aluminum', second)
    fillField('Finish', 'Anodized', second)
    expect(screen.getByText('Ready')).toBeVisible()
    expect(screen.queryByText('Complete')).toBeNull()
    expect(screen.getByText('2 remaining')).toBeVisible()
    clickButton('Done', second)
    const rows = () =>
      within(
        screen.getByRole('list', { name: 'Parts in this job' })
      ).getAllByRole('listitem')
    expect(rows()[0]).toHaveTextContent('pin.kclIncomplete')
    expect(rows()[1]).toHaveTextContent('bracket.kclQty')
    expect(screen.getByText('1 remaining')).toBeVisible()
    expect(partsOf(account.draft.peek()).map((part) => part.entry)).toEqual([
      'bracket.kcl',
    ])
    clickButton('Next: Shipping')
    expect(first.getByLabelText('Finish')).toHaveFocus()
    expect(first.getByLabelText('Material')).toHaveValue('Aluminum')
    fillField('Finish', 'Anodized', first)
    clickButton('Next: Shipping')
    expect(first.getByRole('button', { name: 'Done' })).toHaveFocus()
    clickButton(action, first)
    if (action === 'Cancel') {
      expect(screen.getByRole('button', { name: 'Add a Part' })).toBeEnabled()
    }
    if (action === 'Done') {
      expect(rows()[0]).toHaveTextContent('pin.kclQty')
      expect(rows()[1]).toHaveTextContent('bracket.kclQty')
      clickButton('Edit pin.kcl')
      fillField('Quantity', '4')
      clickButton('Update Part')
      expect(rows()[0]).toHaveTextContent('pin.kclQty 4')
      expect(partsOf(account.draft.peek()).map((part) => part.entry)).toEqual(
        files
      )
    }
    expect(screen.queryByText(/remaining$/)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Edit bracket.kcl' })
    ).toBeVisible()
    expect(screen.queryByLabelText('Material')).toBeNull()
  }
)

it('sends file uploads to the portal and never starts an upload from a drop', async () => {
  const account = await projectQuote()
  const view = render(<JobFormView />)
  const portal = await screen.findByRole('link', {
    name: 'Zoo Manufacturing web portal',
  })
  expect(portal.getAttribute('href')).toMatch(/\/manufacturing\/portal$/)
  expect(screen.queryByText('Choose file')).toBeNull()
  expect(view.container.querySelector('input[type="file"]')).toBeNull()
  for (const name of ['plate.step', 'pin.STP', 'main.kcl']) {
    fireEvent.drop(portal, {
      dataTransfer: { files: [new File(['model'], name)] },
    })
    expect(partsOf(account.draft.peek())).toHaveLength(0)
  }
  expect(
    screen.queryByRole('button', { name: 'Next: Shipping' })
  ).toBeDisabled()
})

it.each(['loose.kcl', 'loose.step'])(
  'refuses %s outside a project before adding it to a quote',
  async (entry) => {
    const account = await projectQuote()
    const part = cloudPart(entry)
    Reflect.deleteProperty(part, 'project')
    part.files = [{ path: entry, data: new Blob(['raw']) }]
    const id = account.addPendingPart(account.draft.peek())
    if (!id) throw new Error('Missing pending part')
    const signal = new AbortController().signal
    account.startPartRead(account.draft.peek(), id, part.entry, signal)
    account.finishPartRead(id, signal, part)
    const card = pendingPartsOf(account.draft.peek())[0]
    expect(card?.issue).toBeInstanceOf(Error)
    expect(card?.part).toBeUndefined()
    expect(account.catalog).not.toHaveBeenCalled()
  }
)

it('lets a new job replace an outdated drawing with the current saved PDF', async () => {
  const account = await projectQuote()
  const part = cloudPart('arm.kcl')
  part.drawings = [{ path: 'detail:rev2.pdf', version: 'older', pending: true }]
  seedDraft(account, { parts: [specified(part)] })
  render(<JobFormView />)
  const next = await screen.findByRole('button', { name: 'Next: Shipping' })
  fireEvent.click(next)
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  expect(partsOf(account.draft.peek())[0].drawings).toEqual(part.drawings)
  clickButton('Edit arm.kcl')
  expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  const pdf = chooseSupportingPdf('detail:rev2.pdf')
  expect(pdf).not.toBeChecked()
  fireEvent.click(pdf)
  clickButton('Update Part')
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([
    { path: 'detail:rev2.pdf' },
  ])
  expect(await advanceToShipping()).toBeVisible()
})
