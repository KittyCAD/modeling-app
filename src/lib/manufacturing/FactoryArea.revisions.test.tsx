import {
  registry,
  clickButton,
  fillField,
  chooseModel,
  seedDraft,
  specified,
  testProjects,
  projectQuote,
  cloudPart,
  openAssembly,
  cloudProjectId,
  submittedParts,
  jobId,
  job,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import workspaces from '@src/lib/workspaces/registry'
import ManufacturingJobs from '@src/lib/manufacturing/ManufacturingJobs'
import { JobFormView } from '@src/lib/manufacturing/FactoryArea'
import { routerService } from '@src/registry/contracts/router'
import { partsOf } from '@src/lib/manufacturing/draft'
import { factoryService } from '@src/lib/manufacturing/registry/contract'

it('keeps an unfinished manufacturing submission until the user confirms replacing it', async () => {
  const account = await projectQuote()
  const unfinished = { parts: [cloudPart('another.kcl')] }
  seedDraft(account, unfinished)
  const router = registry.required(routerService)
  router.setLocation({
    ...router.location.peek(),
    search: '?workspace=manufacture&job=' + jobId,
  })
  vi.spyOn(account, 'detail').mockResolvedValue({
    is_expedited: false,
    job: {
      ...job,
      status: 'quoting',
      current_version_id: 'job-save',
      project_id: cloudProjectId,
    },
    project_id: cloudProjectId,
    current_version: {
      id: 'job-save',
      file_names: ['main.kcl'],
      files: [],
      specs: '',
      created_at: job.updated_at,
      submitted_inputs: {
        parts: [
          {
            path: 'main.kcl',
            project_version_id: 'model-save',
            quantity: 1,
            material: 'Aluminum',
            finish: 'Anodized',
            dependencies: [],
            supporting_files: [],
          },
        ],
      },
    },
  })
  render(
    <MemoryRouter>
      <ManufacturingJobs />
    </MemoryRouter>
  )
  const start = () => clickButton('Revise job')
  await screen.findByText('model-save')
  start()
  expect(screen.getByText('Discard this unfinished job?')).toBeVisible()
  expect(screen.getByText(/continue with the revision for/)).toHaveTextContent(
    jobId
  )
  expect(screen.getByRole('button', { name: 'Go back' })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: 'Discard job' }), {
    detail: 2,
  })
  expect(account.draft.peek()).toBe(unfinished)
  clickButton('Go back')
  expect(account.draft.peek()).toBe(unfinished)
  start()
  expect(account.draft.peek()).toBe(unfinished)
  clickButton('Discard job')
  expect(account.draft.peek()).toMatchObject({
    jobId,
    parts: [{ entry: 'main.kcl' }],
  })
  const revision = account.draft.peek()
  render(<JobFormView />)
  await screen.findByRole('button', { name: 'Edit main.kcl' })
  clickButton('Discard job revision')
  const dialog = await screen.findByRole('dialog', {
    name: 'Discard this revision?',
  })
  expect(dialog).toHaveTextContent(
    'Your original job will not be removed. This only discards the current revision in progress.'
  )
  const keep = within(dialog).getByRole('button', { name: 'Go back' })
  await waitFor(() => expect(keep).toHaveFocus())
  fireEvent.click(keep)
  expect(account.draft.peek()).toBe(revision)
  clickButton('Discard job revision')
  clickButton('Discard revision')
  expect(partsOf(account.draft.peek())).toHaveLength(0)
})

it.each(['unbound', 'other project'])(
  'opens the linked project without losing a revision in an %s pane',
  async (source) => {
    const projects = testProjects()
    const account = await projectQuote(projects, undefined, [workspaces])
    const navigate = vi.fn()
    registry.required(routerService).setNavigate(navigate)
    const draft = {
      jobId,
      jobVersionId: 'job-save',
      parts: [specified(cloudPart('missing.kcl'))],
    }
    seedDraft(account, draft)
    const view = render(
      source === 'unbound' ? (
        <JobFormView />
      ) : (
        openAssembly(projects, { id: 'unrelated', root: '/Other' })('pin.kcl')
      )
    )
    expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Use this model' })).toBeNull()
    expect(screen.queryByText(/Project: Job /)).toBeNull()
    expect(screen.queryByText(/Project: Other/)).toBeNull()
    clickButton('Open linked project')
    const href =
      '/project/' + cloudProjectId + '?workspace=manufacture&scope=project'
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(href, {
        state: expect.objectContaining({
          revealArea: expect.objectContaining({
            href,
            areaId: 'manufacturing',
          }),
        }),
      })
    )
    expect(account.draft.peek()).toBe(draft)
    view.rerender(openAssembly(projects)('pin.kcl'))
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit missing.kcl' })
    )
    clickButton('Replace model')
    const picker = await screen.findByRole('combobox', {
      name: 'Project Files',
    })
    expect(picker).toHaveValue('')
    expect(
      screen.getByRole('button', { name: 'Use this model' })
    ).toBeDisabled()
    fireEvent.change(picker, { target: { value: 'pin.kcl' } })
    expect(screen.getByRole('button', { name: 'Use this model' })).toBeEnabled()
    expect(account.draft.peek().parts).toBe(draft.parts)
  }
)

it.each([
  { entry: 'plate.kcl', base: 'current' },
  { entry: 'plate.kcl', base: 'unchanged' },
  { entry: 'plate.kcl', base: 'superseded' },
  { entry: 'plate.kcl', base: 'changed after preflight' },
  { entry: 'plate.kcl', base: 'already submitted' },
  { entry: 'plate.kcl', base: 'unavailable' },
  { entry: 'plate.kcl', base: 'incomplete' },
  { entry: 'plate.kcl', base: 'missing inputs' },
  { entry: 'plate.kcl', base: 'in production' },
  { entry: 'plate.step', base: 'current' },
])(
  'revises only the latest saved KCL job from Manufacturing: $entry, $base',
  async ({ entry, base }) => {
    const projects = testProjects()
    const account = await projectQuote(projects)
    const model = { material: 'Aluminum', finish: 'Anodized', quantity: 1 }
    const summary = {
      ...job,
      project_id: cloudProjectId,
      status: 'quoting',
      current_version_id: 'job-save',
      part_count: 2,
    }
    let checking = false
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(String(input)).pathname
      if (
        base === 'changed after preflight' &&
        summary.current_version_id === 'job-save' &&
        init?.method === 'POST' &&
        path.endsWith('/versions')
      )
        return Response.json(
          {
            error_code: 'factory_revision_conflict',
            message: 'Version conflict',
          },
          { status: 409 }
        )
      if (path === '/user/projects/' + cloudProjectId)
        return Response.json({
          id: cloudProjectId,
          title: 'Assembly',
          revision: 'model-3',
          access: { scope: 'personal', can_edit: true },
          files: [
            {
              relative_path: 'pin.kcl',
              file_role: 'project_file',
              byte_size: 15,
            },
          ],
        })
      if (path.endsWith('/versions') && init?.method === 'POST')
        return Response.json({ id: jobId, status: 'quoting' })
      if (path.endsWith('/factory/jobs'))
        return Response.json({ items: [summary] })
      if (
        path.endsWith('/factory/jobs/' + jobId) &&
        checking &&
        base === 'unavailable'
      )
        return new Response(null, { status: 503 })
      if (path.endsWith('/factory/jobs/' + jobId)) {
        const coworker = summary.current_version_id === 'coworker-revision'
        const coworkerQuantity = base === 'already submitted' ? 3 : 8
        const drawings = [
          { path: 'drawing.pdf', project_version_id: 'drawing-1' },
        ]
        if (coworker)
          drawings.push({
            path: 'drawing.pdf',
            project_version_id: 'drawing-2',
          })
        return Response.json({
          job: checking && base === 'incomplete' ? undefined : summary,
          project_id: cloudProjectId,
          current_version: {
            id: summary.current_version_id,
            created_at: summary.updated_at,
            submitted_inputs:
              checking && base === 'missing inputs'
                ? undefined
                : {
                    parts: [
                      {
                        ...model,
                        path: entry,
                        quantity:
                          checking && base === 'unchanged' ? 4 : model.quantity,
                        project_version_id: coworker
                          ? 'coworker-model'
                          : 'model-2',
                        supporting_files: drawings,
                      },
                      {
                        ...model,
                        path: 'pin.kcl',
                        project_version_id: coworker ? 'model-3' : 'model-1',
                        quantity: coworker ? coworkerQuantity : model.quantity,
                      },
                    ],
                  },
          },
        })
      }
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', request)
    await account.refresh()
    const router = registry.required(routerService)
    const navigate = vi.fn()
    router.setNavigate(navigate)
    router.setLocation({
      ...router.location.peek(),
      pathname: '/project/' + cloudProjectId,
      search: '?workspace=manufacture&file=pin.kcl',
    })
    const history = render(
      <MemoryRouter>
        <ManufacturingJobs />
      </MemoryRouter>
    )
    clickButton(/Job c2965d7f/)
    clickButton('View Job Details')
    await screen.findByText('model-2')
    expect(navigate).not.toHaveBeenCalled()
    const revise = screen.queryByRole('button', { name: 'Revise job' })
    if (entry === 'plate.step') {
      expect(revise).toBeNull()
      expect(partsOf(account.draft.peek())).toHaveLength(0)
      expect(request).toHaveBeenCalledTimes(2)
      return
    }
    if (!revise) throw new Error('Expected a revision action')
    fireEvent.click(revise)
    history.unmount()
    const area = openAssembly(projects, {
      files: ['main.kcl', 'pin.kcl', 'plate.kcl', 'pin.step'],
    })
    const view = render(area('pin.step'))
    await screen.findByText('Update job for review')
    expect(
      screen.getByRole('link', { name: 'Zoo Manufacturing web portal' })
    ).toBeVisible()
    expect(
      screen.queryByText(/saving your project doesn’t update the job/i)
    ).toBeNull()
    const review = screen.getByRole('button', { name: 'Update job for review' })
    expect(review).toBeDisabled()
    if (base === 'unchanged') {
      expect(review).toHaveAccessibleDescription(/Make a change/i)
      const updateQuantity = (value: string) => {
        clickButton('Edit plate.kcl')
        fillField('Quantity', value)
        clickButton('Update Part')
      }
      updateQuantity('4')
      expect(review).toBeEnabled()
      clickButton('Update job for review')
      fireEvent.click(
        await screen.findByRole('button', { name: 'Edit part details' })
      )
      await screen.findByRole('button', { name: 'Edit plate.kcl' })
      updateQuantity('1')
      expect(
        screen.getByRole('button', { name: 'Update job for review' })
      ).toBeDisabled()
      updateQuantity('4')
      clickButton('Update job for review')
      const submit = await screen.findByRole('button', {
        name: 'Submit revision',
      })
      // The final API preflight still checks the freshly fetched inputs.
      checking = true
      fireEvent.click(submit)
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Nothing changed'
      )
      expect(
        request.mock.calls.some(([, init]) => init?.method === 'POST')
      ).toBe(false)
      return
    }
    view.rerender(area('main.kcl'))
    clickButton('Add a Part')
    const picker = () => screen.getByRole('combobox', { name: 'Project Files' })
    expect(picker()).toHaveValue('')
    expect(screen.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
    expect(screen.queryByRole('option', { name: 'plate.kcl' })).toBeNull()
    clickButton('Cancel')
    const originalParts = account.draft.peek().parts
    clickButton('Edit pin.kcl')
    clickButton('Replace model')
    expect(picker()).toHaveFocus()
    expect(picker()).toHaveValue('pin.kcl')
    expect(screen.queryByRole('option', { name: 'plate.kcl' })).toBeNull()
    expect(screen.queryByRole('option', { name: 'pin.step' })).toBeNull()
    await chooseModel('main.kcl')
    clickButton('Back to revision')
    expect(screen.getByRole('button', { name: 'Update Part' })).toBeEnabled()
    expect(account.draft.peek().parts).toBe(originalParts)
    clickButton('Replace model')
    expect(picker()).toHaveValue('pin.kcl')
    clickButton('Use this model')
    await screen.findByLabelText('Quantity')
    expect(account.draft.peek().parts).toBe(originalParts)
    fillField('Quantity', '3')
    clickButton('Update Part')
    expect(partsOf(account.draft.peek())[1].project.version).toBe('model-3')
    expect(
      screen.getByRole('button', { name: 'Update job for review' })
    ).toBeEnabled()
    expect(screen.queryByLabelText('Recipient')).toBeNull()
    clickButton('Update job for review')
    const submit = await screen.findByRole('button', {
      name: 'Submit revision',
    })
    expect(
      screen.getByRole('button', { name: 'Discard job revision' })
    ).toBeEnabled()
    expect(screen.getByText('Job ' + jobId)).toBeVisible()
    expect(screen.getAllByText('Updated')).toHaveLength(1)
    expect(screen.getByText('Model version updated')).toBeVisible()
    const [plateQuantity, pinQuantity] = screen.getAllByText('Quantity')
    expect(plateQuantity.nextElementSibling).toHaveTextContent(/^1$/)
    expect(pinQuantity.nextElementSibling).toHaveTextContent(
      /Before.*1.*Now.*3/i
    )
    checking = true
    if (base === 'superseded' || base === 'already submitted')
      summary.current_version_id = 'coworker-revision'
    if (base === 'in production') summary.status = 'in_production'
    const posts = () =>
      request.mock.calls.filter(([, init]) => init?.method === 'POST')
    const reviewed = account.draft.peek().order
    fireEvent.click(submit)
    if (
      base === 'superseded' ||
      base === 'changed after preflight' ||
      base === 'already submitted'
    ) {
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('This job has been updated.')
      expect(alert).toHaveFocus()
      expect(
        screen.queryByRole('button', { name: 'Submit revision' })
      ).toBeNull()
      expect(screen.queryByRole('button', { name: 'Keep editing' })).toBeNull()
      expect(account.draft.peek().order).toBe(reviewed)
      expect(account.uncertain.peek()).toBe(false)
      const reapply = 'Start new revision with my changes'
      if (base === 'already submitted') {
        expect(
          await screen.findByText('These changes have already been submitted.')
        ).toBeVisible()
        expect(screen.queryByRole('button', { name: reapply })).toBeNull()
        const jobView = registry.required(factoryService).peek().view
        jobView.open('tab')
        clickButton('View job details')
        expect(jobView.target.peek()).toMatchObject({ tabId: 'tab', jobId })
        expect(account.draft.peek()).toEqual({})
        expect(posts()).toHaveLength(0)
        return
      }

      if (base === 'changed after preflight') {
        // The first read after the 409 still returns the draft's base.
        const retry = await screen.findByRole('button', { name: 'Retry' })
        expect(new URL(String(request.mock.calls.at(-1)?.[0])).pathname).toBe(
          '/user/factory/jobs/' + jobId
        )
        expect(alert).toHaveTextContent('Your draft is still here.')
        expect(screen.queryByRole('button', { name: reapply })).toBeNull()
        expect(account.draft.peek().order).toBe(reviewed)
        expect(await submittedParts(posts())).toMatchObject({
          expected_version_id: 'job-save',
        })
        summary.current_version_id = 'coworker-revision'
        fireEvent.click(retry)
      }

      await screen.findByRole('button', { name: reapply })
      expect(screen.getByRole('region', { name: entry })).toHaveTextContent(
        /PDF: drawing\.pdf.*Original.*Latest submission.*2 versions.*Your draft/i
      )
      const pin = screen.getByRole('region', { name: 'pin.kcl' })
      expect(pin).toHaveTextContent(
        /Quantity.*Original.*1.*Latest submission.*8.*Your draft.*3/i
      )
      expect(pin).toHaveTextContent(
        'Your draft would replace the latest value.'
      )
      expect(account.draft.peek().order).toBe(reviewed)
      clickButton('Discard my draft')
      clickButton(
        'Go back',
        within(
          await screen.findByRole('dialog', { name: 'Discard this revision?' })
        )
      )
      expect(account.draft.peek().order).toBe(reviewed)
      if (base === 'superseded') {
        // Reopening the stale draft needs a fresh catalog before reapplying.
        view.unmount()
        vi.mocked(account.catalog).mockRejectedValueOnce(new Error('Offline'))
        render(area('main.kcl'))
        const reload = await screen.findByRole('button', {
          name: 'Reload options',
        })
        expect(account.draft.peek().order).toBe(reviewed)
        fireEvent.click(reload)
        await waitFor(() =>
          expect(screen.getByRole('button', { name: reapply })).toBeEnabled()
        )
      }
      clickButton(reapply)
      const resubmit = await screen.findByRole('button', {
        name: 'Submit revision',
      })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByRole('region', { name: 'pin.kcl' })).toHaveTextContent(
        /Quantity.*Before.*8.*Now.*3/i
      )
      const rejected = base === 'changed after preflight' ? 1 : 0
      expect(posts()).toHaveLength(rejected)
      fireEvent.click(resubmit)
      expect(await screen.findByText('Job revised')).toBeVisible()
      expect(await submittedParts(posts().slice(rejected))).toMatchObject({
        expected_version_id: 'coworker-revision',
        parts: [
          {
            path: entry,
            project_version_id: 'coworker-model',
            supporting_files: [
              { path: 'drawing.pdf', project_version_id: 'drawing-1' },
              { path: 'drawing.pdf', project_version_id: 'drawing-2' },
            ],
          },
          { path: 'pin.kcl', quantity: 3, project_version_id: 'model-3' },
        ],
      })
      return
    }
    if (base !== 'current') {
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(/could not verify/i)
      expect(
        request.mock.calls.some(([, init]) => init?.method === 'POST')
      ).toBe(false)
      expect(account.uncertain.peek()).toBe(false)
      return
    }
    expect(await screen.findByText('Job revised')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled()
    clickButton('Submit another job')
    await waitFor(() => expect(account.draft.peek()).toEqual({}))
    expect(screen.queryByText('Job revised')).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
    const body = await submittedParts(posts())
    expect(body).not.toHaveProperty('shipping_address_revision_id')
    expect(body).toMatchObject({
      expected_version_id: 'job-save',
      project_id: cloudProjectId,
      parts: [
        {
          path: entry,
          project_version_id: 'model-2',
          supporting_files: [
            { path: 'drawing.pdf', project_version_id: 'drawing-1' },
          ],
        },
        { path: 'pin.kcl', quantity: 3, project_version_id: 'model-3' },
      ],
    })
  }
)

it('returns to Parts without submitting if combining edits makes notes required', async () => {
  const account = await projectQuote()
  const model = specified(cloudPart('pin.kcl'), 'Deburr')
  const edit = { ...model, specs: { ...model.specs, quantity: 3, notes: '' } }
  const base = { jobId, jobVersionId: 'base' }
  seedDraft(account, {
    ...base,
    submittedParts: [model],
    rejection: 'stale',
    order: { ...base, parts: [edit], expedited: false },
  })
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum', 'Other'],
    finishes: ['Anodized'],
    addresses: [],
  })
  const request = vi.fn<typeof fetch>(async () =>
    Response.json({
      job: { ...job, status: 'new', current_version_id: 'latest' },
      project_id: cloudProjectId,
      current_version: {
        id: 'latest',
        submitted_inputs: {
          parts: [
            {
              path: model.entry,
              project_version_id: 'save',
              ...model.specs,
              material: 'Other',
              notes: 'Brass',
            },
          ],
        },
      },
    })
  )
  vi.stubGlobal('fetch', request)
  render(<JobFormView />)
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Start new revision with my changes',
    })
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  expect(screen.getByLabelText('Notes (required)')).toHaveValue('')
  expect(screen.getByLabelText('Material')).toHaveValue('Other')
  expect(account.draft.peek().jobVersionId).toBe('latest')
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
})
