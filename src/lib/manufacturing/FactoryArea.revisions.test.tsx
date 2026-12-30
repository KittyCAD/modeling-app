import { selectionEntry } from '@src/lib/navigation/selection'
import {
  checkBodies,
  chooseModel,
  clickButton,
  cloudPart,
  cloudProjectId,
  fillField,
  job,
  jobExtensions,
  jobId,
  manufacturingList,
  openAssembly,
  projectQuote,
  registry,
  seedDraft,
  specified,
  submittedParts,
  testProjects,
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
import { TestNavigation } from '@src/test-setup/navigation'
import workspaces from '@src/lib/workspaces/registry'
import { routerService } from '@src/lib/navigation/registry/contract'
import { partsOf } from '@src/lib/manufacturing/draft'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'

it('keeps an unfinished manufacturing submission until the user confirms replacing it', async () => {
  const account = await projectQuote(undefined, undefined, jobExtensions)
  const unfinished = { parts: [cloudPart('another.kcl')] }
  seedDraft(account, unfinished)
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
  render(<TestNavigation>{manufacturingList(jobId)}</TestNavigation>)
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
  act(() => account.invalidateDetails(new Set([jobId])))
  await screen.findByText('model-save')
  expect(screen.queryByText('Discard this unfinished job?')).toBeNull()
  start()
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
    registry.required(routerService).connect(navigate)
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
  { entry: 'plate.kcl', base: 'current', timedOut: false },
  { entry: 'plate.kcl', base: 'current', timedOut: true },
  { entry: 'plate.kcl', base: 'unchanged' },
  { entry: 'plate.kcl', base: 'superseded' },
  { entry: 'plate.kcl', base: 'unavailable' },
  { entry: 'plate.kcl', base: 'incomplete' },
  { entry: 'plate.kcl', base: 'missing inputs' },
  { entry: 'plate.kcl', base: 'in production' },
  { entry: 'plate.step', base: 'current' },
])(
  'revises only the latest saved project job from Manufacturing: $entry, $base, timeout: $timedOut',
  async ({ entry, base, timedOut }) => {
    const projects = testProjects()
    const account = await projectQuote(projects, undefined, jobExtensions)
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
      if (path.endsWith('/versions') && init?.method === 'POST') {
        summary.current_version_id = 'job-revised'
        summary.status = 'new'
        return Response.json(summary)
      }
      if (path.endsWith('/factory/jobs'))
        return Response.json({ items: [summary] })
      if (
        path.endsWith('/factory/jobs/' + jobId) &&
        checking &&
        base === 'unavailable'
      )
        return new Response(null, { status: 503 })
      if (path.endsWith('/factory/jobs/' + jobId))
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
                        project_version_id:
                          summary.current_version_id === 'coworker-revision'
                            ? 'coworker-model'
                            : 'model-2',
                        supporting_files: [
                          {
                            path: 'drawing.pdf',
                            project_version_id: 'drawing-1',
                          },
                        ],
                      },
                      {
                        ...model,
                        path: 'pin.kcl',
                        quantity:
                          summary.current_version_id === 'job-revised' ? 3 : 1,
                        project_version_id:
                          summary.current_version_id === 'job-revised'
                            ? 'model-3'
                            : 'model-1',
                      },
                    ],
                  },
          },
        })
      return new Response(null, { status: 404 })
    })
    vi.stubGlobal('fetch', request)
    await account.refresh()
    const router = registry.required(routerService)
    const history = render(
      <TestNavigation>{manufacturingList()}</TestNavigation>
    )
    clickButton(/Job c2965d7f/)
    clickButton('View Job Details')
    await screen.findByText('model-2')
    expect(selectionEntry(router.selection.peek()).search).toBe(
      '?workspace=manufacture&job=' + jobId
    )
    const revise = screen.queryByRole('button', { name: 'Revise job' })
    if (!revise) throw new Error('Expected a revision action')
    fireEvent.click(revise)
    history.unmount()
    const area = openAssembly(projects, {
      files: ['main.kcl', 'pin.kcl', entry, 'pin.step'],
    })
    const view = render(<TestNavigation>{area('pin.step')}</TestNavigation>)
    await screen.findByText('Update job for review')
    expect(
      screen.queryByRole('link', { name: 'Zoo Manufacturing web portal' })
    ).toBeNull()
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
    view.rerender(<TestNavigation>{area('main.kcl')}</TestNavigation>)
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
    expect(screen.getByRole('option', { name: 'pin.step' })).toBeInTheDocument()
    await chooseModel('main.kcl')
    clickButton('Cancel')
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
    if (timedOut) {
      const modelWarning = {
        reason: 'unavailable',
        fingerprint: 'model-2',
      } as const
      checkBodies.mockResolvedValueOnce(
        new Map([[entry, { helpers: [], modelWarning }]])
      )
    }
    clickButton('Update job for review')
    const submit = await screen.findByRole('button', {
      name: 'Submit revision',
    })
    expect(
      screen.getByRole('button', { name: 'Discard job revision' })
    ).toBeEnabled()
    if (timedOut)
      expect(screen.getByText('Unable to verify this model')).toBeVisible()
    expect(screen.getByText('Job ' + jobId)).toBeVisible()
    expect(screen.getAllByText('Updated')).toHaveLength(1)
    expect(screen.getByText('Model version updated')).toBeVisible()
    const [plateQuantity, pinQuantity] = screen.getAllByText('Quantity')
    expect(plateQuantity.nextElementSibling).toHaveTextContent(/^1$/)
    expect(pinQuantity.nextElementSibling).toHaveTextContent(
      /Before.*1.*Now.*3/i
    )
    checking = true
    if (base === 'superseded') summary.current_version_id = 'coworker-revision'
    if (base === 'in production') summary.status = 'in_production'
    fireEvent.click(submit)
    if (base !== 'current') {
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        base === 'superseded' ? /job has changed/i : /could not verify/i
      )
      expect(
        request.mock.calls.some(([, init]) => init?.method === 'POST')
      ).toBe(false)
      expect(account.uncertain.peek()).toBe(false)
      return
    }
    expect(await screen.findByText('Job c2965d7f')).toBeVisible()
    expect(screen.getByText('New')).toBeVisible()
    expect(screen.getByText('model-3')).toBeVisible()
    expect(
      screen.getAllByText('Quantity')[1].nextElementSibling
    ).toHaveTextContent(/^3$/)
    expect(screen.queryByText('Job revised')).toBeNull()
    clickButton('Revise job')
    await screen.findByRole('button', { name: 'Edit pin.kcl' })
    expect(account.draft.peek().jobVersionId).toBe('job-revised')
    expect(partsOf(account.draft.peek())[1].specs.quantity).toBe('3')
    expect(selectionEntry(router.selection.peek()).search).toBe(
      '?workspace=manufacture'
    )
    const posts = request.mock.calls.filter(
      ([, init]) => init?.method === 'POST'
    )
    const body = await submittedParts(posts)
    expect(body).not.toHaveProperty('shipping_address_revision_id')
    expect(body).toMatchObject({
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
