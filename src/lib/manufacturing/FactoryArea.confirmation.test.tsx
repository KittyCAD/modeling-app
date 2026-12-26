import {
  advanceToShipping,
  assemblyResponse,
  checkBodies,
  chooseModel,
  chooseSupportingPdf,
  clickButton,
  cloudPart,
  cloudProjectId,
  fillFactoryShipping,
  fillField,
  mockCloudQuote,
  openAssembly,
  projectQuote,
  seedDraft,
  specified,
  submittedParts,
  testProjects,
  verify,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import {
  EngineUnavailableError,
  foreignImportMessage,
  type Part,
} from '@src/lib/manufacturing/part'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { partsOf, pendingPartsOf } from '@src/lib/manufacturing/draft'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'
import { TestNavigation } from '@src/test-setup/navigation'

it.each(['Parts', 'Shipping', 'Review'])(
  'discards a quote from %s only after confirmation',
  async (step) => {
    const account = await projectQuote()
    const submit = vi.spyOn(account, 'submit')
    const onBack = vi.fn()
    seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    render(<JobFormView onBack={onBack} />)
    await screen.findByRole('button', { name: 'Edit pin.kcl' })
    if (step !== 'Parts') {
      await advanceToShipping()
      fillFactoryShipping()
    }
    if (step === 'Review') {
      clickButton('Next: Review')
      await screen.findByRole('button', { name: 'Confirm and submit' })
    }

    const draft = account.draft.peek()
    clickButton('Discard draft')
    const dialog = await screen.findByRole('dialog', {
      name: 'Discard this unfinished job?',
    })
    expect(dialog).toHaveTextContent(
      'Your project files and submitted jobs won’t change.'
    )
    clickButton('Go back', within(dialog))
    expect(account.draft.peek()).toBe(draft)
    expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
      step
    )
    expect(onBack).not.toHaveBeenCalled()

    clickButton('Discard draft')
    clickButton('Discard job', within(await screen.findByRole('dialog')))
    expect(account.draft.peek()).toEqual({})
    expect(onBack).toHaveBeenCalledOnce()
    expect(submit).not.toHaveBeenCalled()
  }
)

it('summarizes local models in Review without showing snapshot details or checking bodies', async () => {
  const account = await projectQuote()
  const entry = 'arm.kcl'
  const part: Part = {
    entry,
    project: { root: '/Assembly', pdfs: [] },
    source: 'Assembly',
    files: [
      { path: entry, data: new Blob(['saved contents']) },
      { path: 'arm-shape.kcl', data: new Blob(['saved helper']) },
    ],
  }
  seedDraft(account, { parts: [specified(part)] })
  render(<JobFormView />)
  const source = () =>
    screen.getByRole('heading', { name: 'Project: Assembly' })
  expect(source()).toBeVisible()
  await advanceToShipping()
  expect(source()).toBeVisible()
  fillFactoryShipping()
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(source()).toBeVisible()
  expect(screen.getByText('Local')).toBeVisible()
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.getByText(entry)).toBeVisible()
  expect(screen.getByText('Aluminum')).toBeVisible()
  expect(screen.getByText('Anodized')).toBeVisible()
  expect(
    screen.getByText(
      'Zoo Manufacturing will use the latest saved version of your project when you submit.'
    )
  ).toBeVisible()
  expect(screen.queryByText(/bytes/i)).toBeNull()
  expect(screen.queryByText('arm-shape.kcl')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(checkBodies).not.toHaveBeenCalled()
})

it('uses the latest saved cloud version at confirmation for every selected model and PDF', async () => {
  const projects = testProjects()
  let saving = true
  const account = await projectQuote(projects, () =>
    saving ? undefined : 'second-pick-save'
  )
  const drawing = 'detail:rev2.pdf'
  const files = ['pin.kcl', 'bracket.kcl', drawing]
  let revision = 'first-pick-save'
  const { request, projectPath } = mockCloudQuote(() =>
    assemblyResponse(files, revision)
  )
  const onBack = vi.fn()
  const form = openAssembly(projects, { files })('pin.kcl')
  render(
    <TestNavigation>
      <JobFormView {...form.props} onBack={onBack} />
    </TestNavigation>
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('pin.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '7')
  fillField('Notes (optional)', 'Deburr edges')
  fireEvent.click(chooseSupportingPdf(drawing))
  clickButton('Done')
  await screen.findByRole('button', { name: 'Edit pin.kcl' })

  revision = 'second-pick-save'
  clickButton('Add a Part')
  await chooseModel('bracket.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  clickButton('Done')
  await screen.findByRole('button', { name: 'Edit bracket.kcl' })
  expect(request).toHaveBeenCalledTimes(2)
  expect(
    checkBodies.mock.calls.map(([, , parts]) =>
      parts.map(({ entry, project }) => [entry, project.version])
    )
  ).toEqual([
    [['pin.kcl', 'first-pick-save']],
    [['bracket.kcl', 'second-pick-save']],
  ])
  request.mockClear()

  await advanceToShipping()
  fillFactoryShipping()
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(screen.getByText(drawing)).toBeVisible()
  expect(
    screen.queryByText(/saved version (first|second)-pick-save/i)
  ).toBeNull()
  expect(screen.queryByText(/27 bytes/i)).toBeNull()
  expect(request).not.toHaveBeenCalled()
  expect(checkBodies).toHaveBeenCalledTimes(2)

  clickButton('Confirm and submit')
  expect(await screen.findByRole('alert')).toHaveTextContent(/finish saving/)
  expect(request).not.toHaveBeenCalled()
  saving = false
  request.mockResolvedValueOnce(assemblyResponse(['pin.kcl', 'bracket.kcl']))
  clickButton('Confirm and submit')
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent(drawing)
  )
  expect(request).toHaveBeenCalledTimes(1)
  expect(checkBodies).toHaveBeenCalledTimes(2)
  request.mockClear()
  revision = 'confirmation-save'
  const analysis =
    Promise.withResolvers<Awaited<ReturnType<typeof checkBodies>>>()
  checkBodies.mockReturnValueOnce(analysis.promise)
  clickButton('Confirm and submit')
  const submitting = screen.getByRole('button', { name: 'Submitting…' })
  expect(submitting).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Discard draft' })).toBeDisabled()
  expect(within(submitting).getByTestId('spinner')).toBeVisible()

  await waitFor(() => expect(checkBodies).toHaveBeenCalledTimes(3))
  const receipt = Promise.withResolvers<Response>()
  request
    .mockResolvedValueOnce(
      Response.json({ id: 'card', revision_id: 'saved-address' })
    )
    .mockReturnValueOnce(receipt.promise)
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({
        job: { id: 'job-5', status: 'new', current_version_id: 'other' },
        current_version: { id: 'other', file_names: [] },
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        job: { id: 'job-5', status: 'new', current_version_id: 'submitted' },
        project_id: cloudProjectId,
        current_version: {
          id: 'submitted',
          submitted_inputs: {
            parts: [
              { path: 'pin.kcl', project_version_id: revision, quantity: 7 },
              {
                path: 'bracket.kcl',
                project_version_id: revision,
                quantity: 1,
              },
            ],
          },
        },
      })
    )
  await act(async () => analysis.resolve(new Map()))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
  expect(within(submitting).getByTestId('spinner')).toBeVisible()
  await act(async () =>
    receipt.resolve(
      Response.json(
        { id: 'job-5', status: 'new', current_version_id: 'submitted' },
        { status: 201 }
      )
    )
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load this job.'
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  clickButton('Try again')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load this job.'
  )
  clickButton('Try again')
  expect(await screen.findByText('Job job-5')).toBeVisible()
  expect(screen.getByText('pin.kcl')).toBeVisible()
  expect(screen.getByText('bracket.kcl')).toBeVisible()
  expect(screen.getByText('7')).toBeVisible()
  expect(screen.getByText('New')).toBeVisible()
  expect(screen.getByText('Submitted')).toBeVisible()
  expect(screen.getByText('Last edited')).toBeVisible()
  expect(screen.queryByTestId('spinner')).toBeNull()
  expect(
    request.mock.calls.map(([input, init]) => [
      new URL(String(input)).pathname,
      init?.method ?? 'GET',
    ])
  ).toEqual([
    [projectPath, 'GET'],
    ['/user/addresses', 'POST'],
    ['/user/factory/jobs', 'POST'],
    ['/user/factory/jobs/job-5', 'GET'],
    ['/user/factory/jobs/job-5', 'GET'],
    ['/user/factory/jobs/job-5', 'GET'],
  ])
  expect(checkBodies).toHaveBeenCalledTimes(3)
  expect(
    checkBodies.mock.calls[2][2].map((part) => part.project.version)
  ).toEqual([revision, revision])
  const job = request.mock.calls[2]
  const payload = job[1]?.body
  if (!(payload instanceof FormData)) throw new Error('Expected form data')
  expect([...payload.keys()]).toEqual(['body'])
  expect(await submittedParts([job])).toMatchObject({
    project_id: cloudProjectId,
    parts: [
      {
        path: 'pin.kcl',
        project_version_id: revision,
        material: 'Aluminum',
        finish: 'Anodized',
        quantity: 7,
        notes: 'Deburr edges',
        supporting_files: [{ path: drawing, project_version_id: revision }],
      },
      { path: 'bracket.kcl', project_version_id: revision, quantity: 1 },
    ],
  })
  expect(onBack).not.toHaveBeenCalled()
  clickButton('All jobs')
  expect(onBack).toHaveBeenCalledOnce()
  expect(account.draft.peek()).toEqual({})
})

it('shows changed STEP and new KCL warnings before any writes and submits the reviewed bytes only once', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const entry = 'exports/PIN.StP'
  const other = 'cap.step'
  const model = 'design/pin.kcl'
  const step = specified(cloudPart(entry))
  const pdf = 'detail:rev2.pdf'
  const files = [model, entry, other, pdf]
  const warning = { reason: 'unverified', fingerprint: 'selected' } as const
  seedDraft(account, {
    parts: [
      specified(cloudPart(model)),
      { ...step, modelWarning: warning, drawings: [{ path: pdf }] },
      { ...specified(cloudPart(other)), modelWarning: warning },
    ],
  })
  let version = 'next'
  const { request } = mockCloudQuote(() => assemblyResponse(files, version))
  const writes = () =>
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  render(openAssembly(projects, { files })(entry))
  await advanceToShipping()
  fillFactoryShipping()
  clickButton('Next: Review')
  const submit = await screen.findByRole('button', {
    name: 'Confirm and submit',
  })
  expect(screen.getAllByText('Possible duplicate part')).toHaveLength(2)
  expect(screen.getAllByText('Unable to verify this model')).toHaveLength(2)
  const modelWarning = { ...warning, fingerprint: 'changed' }
  const checks = new Map(
    [model, entry, other].map((path) => [
      path,
      {
        helpers: [],
        modelWarning:
          path === model
            ? { ...modelWarning, reason: 'unavailable' as const }
            : modelWarning,
      },
    ])
  )
  checkBodies.mockResolvedValueOnce(checks)
  fireEvent.click(submit)
  const [warningCard, stepCard, otherCard] = await screen.findAllByRole('alert')
  expect(warningCard).toHaveTextContent(model)
  expect(stepCard).toHaveTextContent(entry)
  expect(otherCard).toHaveTextContent(other)
  expect(warningCard).toHaveFocus()
  expect(warningCard).toHaveTextContent(/confirm again/i)
  expect(writes()).toHaveLength(0)
  expect(screen.getByText('100 Sample Street')).toBeVisible()
  expect(screen.getByText(pdf)).toBeVisible()
  // An unrelated save must not keep bouncing the same file back to Review.
  version = 'unrelated-save'
  checkBodies.mockResolvedValueOnce(
    new Map(
      [model, entry, other].map((path) => [
        path,
        {
          helpers: [],
          modelWarning: { ...modelWarning, reason: 'unavailable' as const },
        },
      ])
    )
  )
  fireEvent.click(submit)
  await screen.findByText('Job job-5')
  expect(writes()).toHaveLength(2)
  const body = await submittedParts(writes().slice(1))
  expect(body).toMatchObject({
    project_id: cloudProjectId,
    parts: [
      { path: model, project_version_id: version },
      {
        path: entry,
        project_version_id: version,
        supporting_files: [{ path: pdf, project_version_id: version }],
      },
      { path: other, project_version_id: version },
    ],
  })
  expect(JSON.stringify(body)).not.toContain('fingerprint')
})

it('preserves the draft and retries body validation after a rejected confirmation', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const files = ['arm.kcl', 'detail:rev2.pdf', 'shape.kcl']
  const area = openAssembly(projects, { files })
  const { request } = mockCloudQuote(() => assemblyResponse(files))
  const arm = cloudPart('arm.kcl')
  arm.drawings = [{ path: 'detail:rev2.pdf', version: 'save' }]
  seedDraft(account, { parts: [specified(arm)] })
  const back = render(area('arm.kcl'))
  await screen.findByRole('button', { name: 'Edit arm.kcl' })
  await advanceToShipping()
  fillFactoryShipping()
  back.unmount()
  render(area('arm.kcl'))
  expect(await screen.findByLabelText('Recipient')).toHaveValue('Person')
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
  onTestFinished(() => scroll.mockRestore())
  checkBodies.mockResolvedValueOnce(new Error(foreignImportMessage))
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(checkBodies).not.toHaveBeenCalled()
  clickButton('Confirm and submit')

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(foreignImportMessage)
  expect(
    screen.queryByRole('button', { name: 'Ask Zookeeper for help' })
  ).toBeNull()
  expect(
    within(alert).queryByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeNull()
  expect(scroll.mock.contexts).toContain(alert)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
  expect(screen.getByText('100 Sample Street')).toBeVisible()

  checkBodies.mockResolvedValueOnce(
    new EngineUnavailableError(cloudPart('arm.kcl'))
  )
  clickButton('Confirm and submit')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /modeling engine is temporarily unavailable/i
  )
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )

  checkBodies.mockResolvedValueOnce(
    new Map([['arm.kcl', { helpers: [{ path: 'shape.kcl', size: 51 }] }]])
  )
  clickButton('Confirm and submit')
  expect(await screen.findByText('Job job-5')).toBeVisible()
  expect(checkBodies).toHaveBeenCalledTimes(3)
  clickButton('All jobs')
  const add = await screen.findByRole('button', { name: 'Add a Part' })
  expect(screen.getByRole('button', { name: 'Next: Shipping' })).toBeDisabled()
  expect(account.draft.peek()).toEqual({})
  fireEvent.click(add)
  expect(
    await screen.findByRole('combobox', { name: 'Project Files' })
  ).toHaveValue('')
  expect(screen.getByRole('option', { name: 'arm.kcl' })).toBeEnabled()
  expect(pendingPartsOf(account.draft.peek())).toHaveLength(1)
  expect(
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  ).toHaveLength(2)
})

it('refreshes drawing choices after a saved PDF disappears at confirmation', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const files = ['pin.kcl', 'before.pdf']
  const { request } = mockCloudQuote(() => assemblyResponse(files))
  render(openAssembly(projects, { files })('pin.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('pin.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fireEvent.click(chooseSupportingPdf('before.pdf'))
  clickButton('Done')
  await advanceToShipping()
  fillFactoryShipping()
  clickButton('Next: Review')
  const submit = await screen.findByRole('button', {
    name: 'Confirm and submit',
  })
  request.mockResolvedValueOnce(
    assemblyResponse(['pin.kcl', 'after.pdf'], 'next-save')
  )
  fireEvent.click(submit)
  expect(await screen.findByRole('alert')).toHaveTextContent('before.pdf')
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )

  clickButton('Edit part details')
  clickButton('Edit pin.kcl')
  const replacement = chooseSupportingPdf('after.pdf')
  expect(replacement).not.toBeChecked()
  expect(screen.queryByRole('checkbox', { name: 'before.pdf' })).toBeNull()
  fireEvent.click(replacement)
  clickButton('Update Part')
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([
    { path: 'after.pdf' },
  ])
  clickButton('Return to Review')
  expect(await screen.findByText('100 Sample Street')).toBeVisible()
  expect(verify).toHaveBeenCalledOnce()
})
