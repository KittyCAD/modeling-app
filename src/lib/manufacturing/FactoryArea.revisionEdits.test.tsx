import {
  checkBodies,
  clickButton,
  fillField,
  chooseModel,
  seedDraft,
  specified,
  testProjects,
  projectQuote,
  cloudPart,
  openAssembly,
  assemblyResponse,
  mockCloudQuote,
  jobId,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import {
  EngineUnavailableError,
  foreignImportMessage,
  MultipleSolidsError,
} from '@src/lib/manufacturing/part'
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
import { partsOf } from '@src/lib/manufacturing/draft'

it('shows custom notes errors on the field and clears them when corrected', async () => {
  const account = await projectQuote()
  const other = 'Other (please specify in notes below)'
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum', other],
    finishes: ['Anodized', other],
    addresses: [],
  })
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [specified(cloudPart('pin.kcl'))],
  })
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  fillField('Finish', other)
  const notes = screen.getByLabelText<HTMLTextAreaElement>('Notes (required)')
  expect(notes.validationMessage).toMatch(/custom finish/)
  fillField('Material', other)
  for (const value of ['', '   ', '\t', '\n', ' \t\n']) {
    fillField('Notes (required)', value)
    expect(notes.validationMessage).toBe(
      "Describe the custom material and finish in the part notes. Blank spaces don't count toward a description."
    )
  }
  fillField('Notes (required)', 'Brass with a brushed finish')
  expect(notes).toBeValid()
  fillField('Notes (required)', ' ')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  expect(notes).toBeValid()
})

it.each(['Keep submitted version', 'Update model'])(
  'flags only changed KCL and preserves the unaffected pins: %s',
  async (action) => {
    const account = await projectQuote()
    const plate = specified(cloudPart('plate.kcl'))
    const pin = specified(cloudPart('pin.kcl'), 'Deburr')
    plate.project.root = ''
    pin.project.root = ''
    pin.drawings = [{ path: 'detail.pdf', version: 'drawing-save' }]
    const parts = [plate, pin]
    seedDraft(account, {
      jobId,
      jobVersionId: 'job-save',
      parts,
      submittedParts: parts,
    })
    const files = ['pin.kcl', 'plate.kcl', 'detail.pdf']
    const { request } = mockCloudQuote(() =>
      assemblyResponse(files, 'next-save')
    )
    request
      .mockResolvedValueOnce(assemblyResponse(files, 'next-save'))
      .mockResolvedValueOnce(
        Response.json({
          id: 'save',
          files: files.map((relative_path) => ({
            relative_path,
            file_role: 'project_file',
            byte_size: relative_path === 'pin.kcl' ? 10 : 27,
          })),
        })
      )
    render(<JobFormView />)
    const warning = await screen.findByText('Model has changed')
    expect(warning.closest('li')).toHaveTextContent('pin.kcl')
    expect(screen.queryByRole('button', { name: 'Update model' })).toBeNull()
    clickButton('Edit pin.kcl')
    fillField('Quantity', '7')
    if (action === 'Keep submitted version') {
      clickButton(action)
      expect(screen.queryByText('Model has changed')).toBeNull()
      clickButton('Update Part')
      expect(checkBodies).not.toHaveBeenCalled()
      expect(partsOf(account.draft.peek())[1]).toMatchObject({
        project: { version: 'save' },
        specs: { quantity: 7 },
        drawings: pin.drawings,
      })
      return
    }
    checkBodies.mockImplementationOnce(
      async (_, __, [part]) => new MultipleSolidsError(part)
    )
    clickButton('Update model')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'multiple solid bodies'
    )
    expect(account.draft.peek().parts).toBe(parts)
    clickButton('Update model')
    await screen.findByRole('button', { name: 'Keep' })
    expect(screen.queryByText('Model has changed')).toBeNull()
    expect(screen.getByLabelText('Quantity')).toHaveValue(7)
    expect(account.draft.peek().parts).toBe(parts)
    clickButton('Keep')
    clickButton('Update Part')
    expect(account.draft.peek().parts).toMatchObject([
      plate,
      {
        project: { version: 'next-save' },
        specs: { quantity: 7, notes: 'Deburr' },
        drawings: [{ path: 'detail.pdf', version: 'drawing-save' }],
      },
    ])
    expect(checkBodies).toHaveBeenCalledTimes(2)
    expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
      false
    )
  }
)

it('marks a rejected replacement in Project Files and keeps the revision intact', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const parts = [specified(cloudPart('pin.step'), 'Deburr')]
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts,
    submittedParts: parts,
  })
  const files = ['pin.step', 'main.kcl']
  mockCloudQuote(() => assemblyResponse(files, 'save'))
  render(openAssembly(projects, { files })('pin.step'))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.step' }))
  clickButton('Replace model')
  await chooseModel('main.kcl')
  checkBodies.mockResolvedValueOnce(new Error(foreignImportMessage))
  clickButton('Use this model')
  const alert = await screen.findByRole('alert')
  const picker = screen.getByRole('combobox', { name: 'Project Files' })
  expect(picker).toBeInvalid()
  expect(picker).toHaveAccessibleDescription(foreignImportMessage)
  await chooseModel('pin.step')
  expect(picker).toBeValid()
  expect(alert).not.toBeInTheDocument()
  clickButton('Cancel')
  expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr')
  expect(account.draft.peek().parts).toBe(parts)
})

it('updates revision specs inline without repinning the model or its drawing', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const pin = specified(cloudPart('pin.kcl'))
  pin.drawings = [{ path: 'detail.pdf', version: 'drawing-save' }]
  const submittedParts = [pin]
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: submittedParts,
    submittedParts,
  })
  const files = ['pin.kcl', 'bracket.kcl', 'detail.pdf']
  mockCloudQuote(() => assemblyResponse(files, 'later-save'))
  render(openAssembly(projects, { files })('pin.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  expect(screen.queryByRole('button', { name: 'Remove pin.kcl' })).toBeNull()
  fillField('Quantity', '7')
  clickButton('Replace model')
  await chooseModel('bracket.kcl')
  clickButton('Use this model')
  await screen.findByRole('button', { name: 'Keep' })
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)
  expect(account.draft.peek().parts).toBe(submittedParts)
  clickButton('Cancel')
  clickButton('Edit pin.kcl')
  expect(screen.getByLabelText('Quantity')).toHaveValue(3)
  fillField('Quantity', '7')
  clickButton('Update Part')
  clickButton('Add a Part')
  await chooseModel('bracket.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  clickButton('Done')
  clickButton('Update job for review')
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(account.draft.peek().order?.parts).toMatchObject([
    {
      entry: 'pin.kcl',
      specs: { quantity: 7 },
      project: { version: 'save' },
      drawings: pin.drawings,
    },
    { entry: 'bracket.kcl', project: { version: 'later-save' } },
  ])
})

it.each([
  ['pin.kcl', 'bolt.STEP'],
  ['pin.stp', 'bolt.kcl'],
])(
  'compares %s with its explicit replacement %s and keeps the chosen PDF',
  async (from, to) => {
    const projects = testProjects()
    const account = await projectQuote(projects)
    const original = specified(cloudPart(from), 'Deburr')
    const drawing = { path: 'detail.pdf', version: 'drawing-save' }
    original.drawings = [drawing]
    const parts = [original]
    seedDraft(account, {
      jobId,
      jobVersionId: 'job-save',
      parts,
      submittedParts: parts,
    })
    const files = [from, to, drawing.path]
    mockCloudQuote(() => assemblyResponse(files, 'replacement-save'))
    render(openAssembly(projects, { files })(from))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit ' + from }))
    clickButton('Replace model')
    await chooseModel(to)
    clickButton('Use this model')
    const keep = await screen.findByRole('button', { name: 'Keep' })
    expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr')
    expect(
      screen.getByRole('button', { name: 'Update job for review' })
    ).toBeDisabled()
    fireEvent.click(keep)
    clickButton('Update Part')
    clickButton('Update job for review')
    await screen.findByRole('button', { name: 'Submit revision' })
    expect(screen.getByText('Model: ' + from + ' → ' + to)).toBeVisible()
    expect(screen.queryByText('Removed')).toBeNull()
    expect(screen.queryByText('Added')).toBeNull()
    expect(account.draft.peek().order?.parts).toMatchObject([
      {
        entry: to,
        specs: { ...original.specs, quantity: 3 },
        drawings: [drawing],
        project: { version: 'replacement-save' },
      },
    ])
  }
)

it('marks the original file as added when both the replacement and original are requested', async () => {
  const account = await projectQuote()
  const original = specified(cloudPart('pin.kcl'))
  const replacement = {
    ...specified(cloudPart('pin.step')),
    replaces: original.entry,
  }
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [replacement, original],
    submittedParts: [original],
  })
  render(<JobFormView />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Update job for review' })
  )
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(screen.getByText('Model: pin.kcl → pin.step')).toBeVisible()
  expect(screen.getByRole('region', { name: 'pin.kcl' })).toHaveTextContent(
    'Added'
  )
  expect(screen.getAllByText('Possible duplicate part')).toHaveLength(2)
})

it('drops a revision warning when the rejected model is removed', async () => {
  const account = await projectQuote()
  const pair = specified(cloudPart('pair.kcl'))
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [
      specified(cloudPart('pin.kcl')),
      pair,
      specified(cloudPart('arm.kcl')),
    ],
  })
  render(<JobFormView />)
  checkBodies.mockResolvedValueOnce(new MultipleSolidsError(pair))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Update job for review' })
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('pair.kcl')
  clickButton('Remove arm.kcl')
  expect(screen.getByRole('alert')).toHaveTextContent('pair.kcl')
  clickButton('Remove pair.kcl')
  expect(screen.queryByRole('alert')).toBeNull()

  checkBodies.mockResolvedValueOnce(
    new EngineUnavailableError(cloudPart('pin.kcl'))
  )
  clickButton('Update job for review')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'temporarily unavailable'
  )

  const other = render(<JobFormView />)
  const pane = within(other.container)
  fireEvent.click(
    await pane.findByRole('button', { name: 'Update job for review' })
  )
  const response =
    Promise.withResolvers<Awaited<ReturnType<typeof account.submit>>>()
  vi.spyOn(account, 'submit').mockReturnValueOnce(response.promise)
  fireEvent.click(await pane.findByRole('button', { name: 'Submit revision' }))
  other.unmount()
  const reopened = render(<JobFormView />)
  await act(async () =>
    response.resolve({ kind: 'rejected', message: 'Check the revision' })
  )
  expect(await screen.findAllByText('Check the revision')).toHaveLength(2)
  fireEvent.click(
    within(reopened.container).getByRole('button', {
      name: 'Edit part details',
    })
  )
  expect(screen.queryByText('Check the revision')).toBeNull()
  expect(screen.queryAllByRole('alert')).toHaveLength(0)
})

it('keeps unavailable revision choices visible until both are explicitly replaced', async () => {
  const account = await projectQuote()
  const first = specified(cloudPart('plate.kcl'))
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [
      {
        ...first,
        specs: {
          ...first.specs,
          material: 'Retired metal',
          finish: 'Retired finish',
        },
      },
      specified(cloudPart('pin.kcl')),
    ],
  })
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  fillField('Quantity', '8')
  expect(
    screen.getByRole('button', { name: 'Update job for review' })
  ).toBeDisabled()
  clickButton('Update Part')
  clickButton('Update job for review')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /plate.kcl.*material and finish/
  )
  expect(account.draft.peek().order).toBeUndefined()
  clickButton('Edit plate.kcl')
  expect(screen.getByLabelText('Material')).toHaveValue('Retired metal')
  expect(screen.getByLabelText('Finish')).toHaveValue('Retired finish')
  fillField('Material', 'Aluminum')
  clickButton('Update Part')
  expect(account.draft.peek().order).toBeUndefined()
  fillField('Finish', 'Anodized')
  clickButton('Update Part')
  await waitFor(() =>
    expect(partsOf(account.draft.peek())[0].specs).toMatchObject({
      material: 'Aluminum',
      finish: 'Anodized',
    })
  )
  clickButton('Update job for review')
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(
    account.draft.peek().order?.parts.map((part) => part.specs)
  ).toMatchObject([
    { material: 'Aluminum', finish: 'Anodized', quantity: 3 },
    { quantity: 8 },
  ])
})

it('picks revision PDFs without changing the submitted model or silently replacing a drawing', async () => {
  const account = await projectQuote()
  const model = specified(cloudPart('pin.kcl'))
  const drawing = { path: 'detail.pdf', version: 'submitted-drawing' }
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [
      {
        ...model,
        project: { ...model.project, root: '', pdfs: [] },
        drawings: [drawing],
      },
    ],
  })
  const { request } = mockCloudQuote(() =>
    assemblyResponse(['pin.kcl', 'detail.pdf', 'second.pdf'], 'project-save')
  )
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  const picker = await screen.findByLabelText('Supporting PDF')
  vi.stubGlobal(
    'confirm',
    vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  )
  fireEvent.change(picker, { target: { value: drawing.path } })
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([drawing])
  fireEvent.change(picker, { target: { value: drawing.path } })
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([drawing])
  expect(
    screen.getByRole('button', { name: 'Update job for review' })
  ).toBeDisabled()
  clickButton('Update Part')
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([
    { path: drawing.path, version: 'project-save' },
  ])
  clickButton('Edit pin.kcl')
  clickButton('Remove PDF')
  fillField('Supporting PDF', 'second.pdf')
  clickButton('Update Part')
  clickButton('Update job for review')
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(account.draft.peek().order?.parts[0]).toMatchObject({
    project: { version: 'save' },
    drawings: [{ path: 'second.pdf', version: 'project-save' }],
  })
  expect(request).toHaveBeenCalledOnce()
})
