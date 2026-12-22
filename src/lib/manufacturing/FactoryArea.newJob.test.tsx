import {
  registry,
  clickButton,
  pendingDraft,
  seedDraft,
  specified,
  testProjects,
  projectQuote,
  cloudPart,
  openAssembly,
} from '@src/lib/manufacturing/FactoryAreaFixtures'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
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
import ModalContainer from 'react-modal-promise'
import { onTestFinished, expect, it, vi } from 'vitest'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import workspaces from '@src/lib/workspaces/registry'
import ManufacturingJobs from '@src/lib/manufacturing/ManufacturingJobs'
import { JobFormView } from '@src/lib/manufacturing/FactoryArea'
import manufacture from '@src/lib/manufacturing/registry'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { createArrangement } from '@src/lib/workspaces/layout'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { partsOf, pendingPartsOf } from '@src/lib/manufacturing/draft'
import type { FactoryDraft } from '@src/lib/manufacturing/account'

async function newJobFromLocalProject(draft: FactoryDraft) {
  const projects = testProjects()
  const request = vi.fn(async () => Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  await registry.configure([
    workspaces,
    manufacture,
    provide(projectSessionService, projects),
    provide(routerService, createNavigationService()),
    provide(authService, {
      user: signal({ id: 'test' }),
      token: signal('test'),
      isLoggedIn: signal(true),
    } as unknown as AuthRegistryService),
  ])
  const state = registry.required(factoryService).peek()
  if (!('account' in state)) throw new Error('Missing Manufacturing account')
  const { account } = state
  vi.spyOn(account, 'catalog').mockResolvedValue({
    materials: ['Aluminum'],
    finishes: ['Anodized'],
    addresses: [],
  })
  seedDraft(account, draft)
  const root = '/Fixture'
  const opening = projects.openProject({
    contents: {
      name: 'Fixture',
      path: root,
      children: [
        { name: 'main.kcl', path: '/Fixture/main.kcl', children: null },
      ],
    },
    metadata: { title: 'Fixture', readWriteAccess: true },
  })
  const tabs = registry.required(workspaceTabsService)
  const select = vi.fn()
  tabs.visitProject(
    {
      scope: 'project',
      project: { kind: 'local', path: root },
      file: 'main.kcl',
    },
    opening,
    projects.retain,
    'manufacture'
  )
  const tabId = tabs.activeId.peek()
  if (!tabId) throw new Error('Missing tab')
  const workspace = registry
    .get(workspaceDefinitionsFacet)
    .find(({ workspace }) => workspace.id === 'manufacture')?.workspace
  if (!workspace) throw new Error('Missing Manufacture workspace')
  const arrangement = createArrangement(workspace)
  onTestFinished(
    tabs.connectSelection(() => ({
      tabId,
      workspace,
      arrangement,
      options: [workspace],
      select,
    }))
  )
  render(
    <>
      <ManufacturingJobs />
      <JobFormView binding={{ opening }} />
      <ModalContainer enterTimeout={0} exitTimeout={0} />
    </>
  )
  await screen.findByRole('button', { name: 'Submit a New Job' })
  return { account, request, select }
}

it('starts a new job in the active project after selecting a model elsewhere without adding it', async () => {
  const candidate = cloudPart('main.kcl')
  const { request, select } = await newJobFromLocalProject(
    pendingDraft(candidate)
  )
  const picker = await screen.findByRole('combobox', { name: 'Project Files' })
  expect(picker).toBeDisabled()
  expect(screen.getByLabelText('1 part')).toBeVisible()
  expect(screen.getByText(/Parts from other projects/)).toBeVisible()
  const before = request.mock.calls.length
  clickButton('Submit a New Job')
  expect(select).toHaveBeenCalledWith('manufacture', 'manufacturing')
  expect(picker).not.toBeInTheDocument()
  clickButton('Add a Part')
  expect(screen.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
    ''
  )
  expect(
    screen.getByRole('heading', { name: 'Project: Fixture' })
  ).toBeVisible()
  expect(screen.getByRole('option', { name: 'main.kcl' })).toBeEnabled()
  expect(screen.queryByText(/Parts from other projects/)).toBeNull()
  expect(request).toHaveBeenCalledTimes(before)
})

it.each(['specs', 'PDF', 'added part', 'revision'])(
  'asks before replacing a submission with %s from another project',
  async (kind) => {
    const part = cloudPart('main.kcl')
    const draft: FactoryDraft =
      kind === 'specs'
        ? pendingDraft(specified(part, 'Keep these notes'))
        : kind === 'PDF'
          ? pendingDraft({
              ...part,
              drawings: [{ path: 'detail:rev2.pdf', version: 'save' }],
            })
          : kind === 'revision'
            ? {
                parts: [specified(part)],
                jobId: 'sent-job',
                jobVersionId: 'job-save',
              }
            : { parts: [specified(part)] }
    const { account, request, select } = await newJobFromLocalProject(draft)
    const start = async () => {
      clickButton('Submit a New Job')
      return screen.findByRole('dialog', {
        name:
          kind === 'revision'
            ? 'Discard this revision?'
            : 'Discard this unfinished job?',
      })
    }
    const reads = request.mock.calls.length
    const dialog = await start()
    expect(dialog).toHaveTextContent('Assembly')
    expect(dialog).toHaveTextContent('start a new job in Fixture')
    expect(dialog).toHaveTextContent(
      kind === 'revision'
        ? 'Your original job will not be removed. This only discards the current revision in progress.'
        : 'Your project files and submitted jobs won’t change.'
    )
    expect(select).not.toHaveBeenCalled()
    expect(account.draft.peek()).toBe(draft)
    expect(
      within(dialog).getByRole('button', { name: 'Resume Draft' })
    ).toHaveFocus()
    clickButton('Resume Draft')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(account.draft.peek()).toBe(draft)
    expect(account.catalog).toHaveBeenCalledTimes(1)
    expect(select).not.toHaveBeenCalled()
    await start()
    clickButton(kind === 'revision' ? 'Discard revision' : 'Discard job')
    await waitFor(() =>
      expect(select).toHaveBeenCalledWith('manufacture', 'manufacturing')
    )
    const add = await screen.findByRole('button', { name: 'Add a Part' })
    expect(account.draft.peek()).toEqual({})
    fireEvent.click(add)
    const picker = await screen.findByRole('combobox', {
      name: 'Project Files',
    })
    expect(picker).toBeEnabled()
    expect(picker).toHaveValue('')
    expect(
      screen.getByRole('heading', { name: 'Project: Fixture' })
    ).toBeVisible()
    expect(screen.getByLabelText('1 part')).toBeVisible()
    expect(pendingPartsOf(account.draft.peek())).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(reads)
  }
)

it('ignores a stale discard after the shared submission changes', async () => {
  const part = cloudPart('main.kcl')
  const { account, select } = await newJobFromLocalProject({ parts: [part] })
  clickButton('Submit a New Job')
  await screen.findByRole('dialog')
  const changed = { parts: [specified(part)] }
  act(() => {
    seedDraft(account, changed)
  })
  clickButton('Discard job')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(account.draft.peek()).toBe(changed)
  expect(select).not.toHaveBeenCalled()
})

it('does not discard a pending or unconfirmed submission on a new job request', async () => {
  const draft = pendingDraft(cloudPart('main.kcl'))
  const { account } = await newJobFromLocalProject(draft)
  for (const blocker of [account.pending, account.uncertain]) {
    act(() => {
      blocker.value = true
    })
    clickButton('Submit a New Job')
    expect(account.draft.peek()).toBe(draft)
    act(() => {
      blocker.value = false
    })
  }
  const uncertainCopy = { ...draft, copyUncertain: true }
  act(() => {
    seedDraft(account, uncertainCopy)
  })
  clickButton('Submit a New Job')
  expect(account.draft.peek()).toBe(uncertainCopy)
  expect(screen.getByText('Check your Zoo Cloud library')).toBeVisible()
})

it('keeps a pending part tied to its source project when filenames match', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  seedDraft(
    account,
    pendingDraft(specified(cloudPart('pin.kcl'), 'Deburr edges'))
  )
  const other = () =>
    openAssembly(projects, {
      root: '/Other',
      id: '2b26ef44-a293-4de9-97eb-f464fac01100',
      files: ['pin.kcl'],
    })('pin.kcl')

  const view = render(other())
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /parts from other projects aren.t supported/i
  )
  expect(screen.getByRole('combobox', { name: 'Project Files' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Add a Part' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()

  view.rerender(openAssembly(projects)('pin.kcl'))
  expect(await screen.findByLabelText('Quantity')).toHaveValue(3)
  expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr edges')
  expect(screen.queryByRole('button', { name: 'Edit pin.kcl' })).toBeNull()
  view.rerender(other())
  const clear = await screen.findByRole('button', { name: 'Cancel' })
  fireEvent.click(clear)
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  )
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps the committed parts when browsing a different project', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  seedDraft(account, {
    parts: [specified(cloudPart('pin.kcl'))],
  })
  const other = openAssembly(projects, {
    root: '/Other',
    id: '2b26ef44-a293-4de9-97eb-f464fac01100',
    files: ['mount.kcl'],
  })
  render(other('mount.kcl'))
  expect(
    await screen.findByText(/parts from other projects aren.t supported/i)
  ).toBeVisible()
  expect(screen.queryByRole('option', { name: 'mount.kcl' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Edit pin.kcl' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Add a Part' })).toBeNull()
  expect(partsOf(account.draft.peek()).map((part) => part.entry)).toEqual([
    'pin.kcl',
  ])
})
