import {
  checkBodies,
  registry,
  clickButton,
  fillField,
  chooseSupportingPdf,
  chooseModel,
  seedDraft,
  specified,
  advanceToShipping,
  testProjects,
  projectQuote,
  cloudPart,
  openAssembly,
  assemblyResponse,
  mockCloudQuote,
  cloudProjectId,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import {
  BodyCheckError,
  MultipleSolidsError,
} from '@src/lib/manufacturing/part'
import { signal } from '@preact/signals-core'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { provide } from 'plankton'
import { expect, it, vi } from 'vitest'
import workspaces from '@src/lib/workspaces/registry'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { partsOf, pendingPartsOf } from '@src/lib/manufacturing/draft'

it.each([false, true])(
  'shows the rejected filename without restoring the previous model (existing part: %s)',
  async (hasPart) => {
    const files = ['pin.kcl', 'main.kcl', 'pair.kcl']
    const projects = testProjects()
    const account = await projectQuote(projects)
    if (hasPart)
      seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    mockCloudQuote(() => assemblyResponse(files))
    const project = within(
      render(openAssembly(projects, { files })('main.kcl')).container
    )
    const other = within(render(<JobFormView />).container)
    fireEvent.click(await project.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('main.kcl', project)
    expect(await other.findByLabelText('Material')).toBeEnabled()

    checkBodies.mockImplementationOnce(
      async (_, __, parts) => new MultipleSolidsError(parts[0])
    )
    await chooseModel('pair.kcl', other)
    expect(await other.findByRole('alert')).toHaveTextContent(
      'pair.kcl contains multiple solid bodies'
    )
    for (const pane of [project, other]) {
      expect(pane.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
        'pair.kcl'
      )
      expect(
        pane.getByText('pair.kcl', { selector: 'summary strong' })
      ).toBeVisible()
    }
    expect(screen.queryAllByLabelText('Material')).toHaveLength(0)
    expect(other.getByRole('button', { name: 'Done' })).toBeDisabled()
    if (hasPart) {
      expect(
        other.getByRole('button', { name: 'Edit pin.kcl' }).closest('li')
      ).toHaveTextContent('Qty 3')
    }

    clickButton('Add a Part', other)
    const [, sibling] = other.getAllByRole('combobox', {
      name: 'Project Files',
    })
    expect(
      within(sibling).queryByRole('option', { name: 'pair.kcl' })
    ).toBeNull()
    fireEvent.click(other.getAllByRole('button', { name: 'Cancel' })[1])
    await chooseModel('main.kcl', other)
    expect(await project.findByLabelText('Material')).toBeEnabled()
    expect(other.queryByRole('alert')).toBeNull()
  }
)

it('keeps failed STEP choices selected and gives STEP-specific guidance', async () => {
  const projects = testProjects()
  await projectQuote(projects)
  const files = ['pair.STP', 'broken.step']
  mockCloudQuote(() => assemblyResponse(files))
  render(openAssembly(projects, { files })('pair.STP'))
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  expect(
    screen.queryByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeNull()
  checkBodies.mockImplementationOnce(
    async (_, __, [part]) => new MultipleSolidsError(part)
  )
  await chooseModel('pair.STP')
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(/separate STEP file/)
  expect(alert).not.toHaveTextContent(/KCL|Hidden solids/)
  expect(screen.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
    'pair.STP'
  )
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  checkBodies.mockResolvedValueOnce(
    new BodyCheckError(cloudPart('broken.step'), 'Invalid STEP file.')
  )
  await chooseModel('broken.step')
  await screen.findByText('Invalid STEP file.')
  expect(screen.getByText('Invalid model')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
    'broken.step'
  )
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(screen.queryByLabelText('Material')).toBeNull()
})

it('keeps unfinished specs across a rejected switch and another valid selection', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const files = ['first.kcl', 'second.kcl', 'pair.kcl', 'detail.pdf']
  mockCloudQuote(() => assemblyResponse(files))
  render(openAssembly(projects, { files })('first.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('first.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '12')
  fillField('Notes (optional)', 'Deburr')
  fireEvent.click(chooseSupportingPdf('detail.pdf'))
  checkBodies.mockImplementationOnce(
    async (_, __, parts) => new MultipleSolidsError(parts[0])
  )
  await chooseModel('pair.kcl')
  expect(await screen.findByRole('alert')).toHaveTextContent('pair.kcl')
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(partsOf(account.draft.peek())).toHaveLength(0)
  await chooseModel('second.kcl')
  expect(await screen.findByLabelText('Quantity')).toHaveValue(12)
  expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr')
  expect(chooseSupportingPdf('detail.pdf')).toBeChecked()
  expect(checkBodies.mock.calls.map(([, , parts]) => parts[0].entry)).toEqual([
    'first.kcl',
    'pair.kcl',
    'second.kcl',
  ])
  clickButton('Done')
  expect(account.draft.peek().parts).toMatchObject([
    {
      entry: 'second.kcl',
      specs: {
        material: 'Aluminum',
        finish: 'Anodized',
        quantity: 12,
        notes: 'Deburr',
      },
    },
  ])
})

it('rejects a multi-solid model before showing specs and lets a corrected save be picked', async () => {
  const projects = testProjects()
  const visible = signal(false)
  const reveal = () => {
    visible.value = true
    return undefined
  }
  const ask = vi.fn((_: string): Error | undefined => reveal())
  ask.mockImplementationOnce(() => {
    reveal()
    return new Error('Connect Zookeeper to this project, then try again.')
  })
  const forProject = vi.fn(() => ({
    visible: visible.value,
    reveal,
    ask,
    startConversation: vi.fn(),
  }))
  const account = await projectQuote(projects, undefined, [
    workspaces,
    provide(zookeeperQuickPromptService, {
      forProject,
      attach: vi.fn(),
      openWithPrompt: vi.fn(),
      openWithDraft: vi.fn(),
    }),
  ])
  const navigate = vi.fn()
  registry.required(routerService).connect(navigate)
  seedDraft(account, {
    parts: [specified(cloudPart('pin.kcl'))],
  })
  const entry = 'bracket.kcl'
  const files = ['pin.kcl', entry]
  let revision = 'multi-solid-save'
  const { request } = mockCloudQuote(() => assemblyResponse(files, revision))
  const validation = Promise.withResolvers<Error>()
  checkBodies.mockReturnValueOnce(validation.promise)
  const view = openAssembly(projects, { files })('pin.kcl')
  const tabs = registry.required(workspaceTabsService)
  tabs.visitProject(
    {
      scope: 'project',
      project: { kind: 'cloud', id: cloudProjectId },
      file: 'pin.kcl',
    },
    view.props.binding.opening,
    projects.retain,
    'manufacture'
  )
  render(view)
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel(entry)
  await waitFor(() => expect(checkBodies).toHaveBeenCalledOnce())
  expect(screen.getByText('Analyzing…')).toBeVisible()
  expect(ask).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Material')).toBeNull()
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  await act(async () => {
    validation.resolve(new MultipleSolidsError(checkBodies.mock.calls[0][2][0]))
  })

  const warning = await screen.findByRole('alert')
  expect(warning).toHaveTextContent('One solid body per part')
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(warning).toHaveTextContent(entry + ' contains multiple solid bodies.')
  expect(screen.getByText('Invalid model')).toBeVisible()
  expect(warning).toHaveTextContent('Hidden solids count.')
  const picker = screen.getByRole('combobox', { name: 'Project Files' })
  expect(picker).toHaveValue(entry)
  expect(picker).toHaveAttribute('aria-describedby', warning.id)
  expect(picker).toBeInvalid()
  const draft = account.draft.peek()
  expect(ask).not.toHaveBeenCalled()
  expect(visible.value).toBe(false)
  const help = await screen.findByRole('button', {
    name: 'Ask Zookeeper for help',
  })
  fireEvent.click(help)
  expect(forProject).toHaveBeenCalledWith(view.props.binding.opening)
  expect(visible.value).toBe(true)
  expect(
    await screen.findByText(
      'Connect Zookeeper to this project, then try again.'
    )
  ).toBeVisible()
  clickButton('Ask Zookeeper for help')
  const [prompt] = ask.mock.calls[1]
  expect(prompt).toContain(entry)
  expect(prompt).toMatch(/ready to submit to Zoo Manufacturing/i)
  expect(prompt).toMatch(/plan only/i)
  expect(prompt).not.toContain('pin.kcl')
  expect(
    screen.getByText('Follow the conversation in Zookeeper.')
  ).toBeVisible()
  act(() => {
    visible.value = false
  })
  clickButton('Show Zookeeper')
  expect(visible.value).toBe(true)
  expect(ask).toHaveBeenCalledTimes(2)
  expect(navigate).not.toHaveBeenCalled()
  expect(account.draft.peek()).toBe(draft)
  expect(screen.queryByLabelText('Material')).toBeNull()
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(pendingPartsOf(account.draft.peek())[0]?.part).toBeUndefined()
  clickButton('Cancel')
  expect(await advanceToShipping()).toBeVisible()
  clickButton('Back')

  revision = 'corrected-save'
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel(entry)
  expect(await screen.findByLabelText('Material')).toBeEnabled()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(
    pendingPartsOf(account.draft.peek())[0]?.part?.project.version
  ).toBeUndefined()
  expect(
    screen.queryByRole('button', { name: 'Ask Zookeeper for help' })
  ).toBeNull()
  expect(screen.queryByText('Follow the conversation in Zookeeper.')).toBeNull()
  expect(ask).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('combobox', { name: 'Project Files' })).toBeValid()
  expect(
    checkBodies.mock.calls.map(([, , parts]) =>
      parts.map(({ entry, project }) => [entry, project.version])
    )
  ).toEqual([[[entry, 'multi-solid-save']], [[entry, 'corrected-save']]])
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
})
