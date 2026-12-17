import type * as Kittycad from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { CloudApiError } from '@src/lib/cloudProjects/runtime/api'
import type * as CloudApi from '@src/lib/cloudProjects/runtime/api'
import { act, cleanup, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Project } from '@src/lib/projectSession/next/types'
import {
  createFactoryForm,
  type FactoryWriteResult,
} from '@src/lib/factory/jobs'
import FactoryArea from '@src/lib/factory/FactoryArea'

const api = vi.hoisted(() => ({
  loadFactoryOptions: vi.fn(),
  loadSavedFiles: vi.fn(),
  loadSubmittedJob: vi.fn(),
  writeFactoryJob: vi.fn(),
  getProject: vi.fn(),
  save: vi.fn(),
  listLibraries: vi.fn(),
  navigate: vi.fn(),
}))
const auth = {
  user: signal({ id: 'user-id' }),
  token: signal('test-token'),
  organization: {
    current: signal<{ id: string } | undefined>(undefined),
    loading: signal(false),
    error: signal(undefined),
  },
}
vi.mock('@src/lib/factory/api', () => api)
vi.mock('@kittycad/lib', async (importOriginal) => ({
  ...(await importOriginal<typeof Kittycad>()),
  projects: { get_project: api.getProject },
}))
const app = {
  registry: {
    optional: () => auth,
    required: () => ({ navigate: api.navigate }),
  },
}
const localPaths = ['bracket.kcl', 'shaft.kcl', 'drawing.pdf']
vi.mock('@src/lib/projectSession/projectFiles', () => ({
  walkProjectFiles: async (
    _: unknown,
    root: string,
    visit: (path: string, name: string) => void
  ) => localPaths.forEach((path) => visit(root, path)),
  collectProjectFilesForUpload: async () =>
    localPaths.map((relativePath) => ({
      relativePath,
      data: new Uint8Array(),
    })),
}))
vi.mock('@src/lib/cloudProjects/runtime/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CloudApi>()),
  createRemoteProject: api.save,
  listRemoteProjectLibraries: api.listLibraries,
}))
vi.mock('@src/lib/boot', () => ({
  useApp: () => app,
}))
vi.mock('@src/lib/kcClient', () => ({ createKCClient: () => ({}) }))
vi.mock('@src/lib/workspaces/AreaMenu', () => ({ AreaMenu: () => null }))
vi.mock('@src/lib/openWindow', () => ({
  openExternalBrowserIfDesktop: () => undefined,
}))
vi.mock('@src/lib/withBaseURL', () => ({
  withAPIBaseURL: () => 'https://api.example.test',
  withSiteBaseURL: (path: string) => `https://example.test${path}`,
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.clearAllMocks()
  auth.user.value = { id: 'user-id' }
  auth.organization.current.value = undefined
  api.save.mockReset()
  api.writeFactoryJob.mockReset()
  api.listLibraries.mockReset().mockResolvedValue([])
  api.getProject.mockResolvedValue({
    id: 'project-id',
    access: { scope: 'personal', can_edit: true },
  })
  api.loadFactoryOptions.mockResolvedValue({
    materials: ['6061 Aluminum'],
    finishes: ['As machined'],
    jobs: [],
    versions: [
      {
        id: 'saved-version',
        is_current: true,
        created_at: '2026-12-16T00:00:00Z',
      },
    ],
    addresses: [
      {
        revision_id: 'address-id',
        contact: {},
        postal: { street1: 'Test address', city: 'Test city' },
      },
    ],
  })
  api.loadSavedFiles.mockResolvedValue({ models: ['bracket.kcl'], pdfs: [] })
})

function renderArea(local = false) {
  const forms = new Map<string, ReturnType<typeof createFactoryForm>>()
  const controller = new AbortController()
  const opening = {
    signal: controller.signal,
    project: signal<Project>({
      storage: local ? undefined : { type: 'cloud', projectId: 'project-id' },
      contents: { name: 'Project', path: '/project', children: [] },
      metadata: { title: 'Project', readWriteAccess: true },
    }),
    files: { read: vi.fn(), readBytes: vi.fn(), write: vi.fn() },
  }
  const props = {
    opening,
    Files: () => null,
    formFor: (key: string) => {
      const existing = forms.get(key)
      if (existing) return existing
      const form = createFactoryForm()
      forms.set(key, form)
      return form
    },
    lifetime: controller.signal,
  }
  const view = render(
    <>
      <section aria-label="First placement">
        <FactoryArea {...props} />
      </section>
      <section aria-label="Second placement">
        <FactoryArea {...props} />
      </section>
    </>
  )
  return {
    view,
    switchProject: (path: string) => {
      const project = opening.project.peek()
      opening.project.value = {
        ...project,
        contents: { ...project.contents, path },
      }
    },
  }
}

it('shares a single draft and write between two Area placements, then lets the user start another job', async () => {
  const result = Promise.withResolvers<FactoryWriteResult>()
  api.writeFactoryJob.mockReturnValue(result.promise)
  const user = userEvent.setup()
  const { view } = renderArea()
  const first = within(view.getByRole('region', { name: 'First placement' }))
  const second = within(view.getByRole('region', { name: 'Second placement' }))
  await first.findByRole('option', { name: 'bracket.kcl' })
  await user.selectOptions(
    first.getByRole('combobox', { name: 'Model file' }),
    'bracket.kcl'
  )
  await user.click(first.getByRole('button', { name: 'Add part' }))
  await user.selectOptions(
    second.getByRole('combobox', { name: 'Material' }),
    '6061 Aluminum'
  )
  await user.selectOptions(
    second.getByRole('combobox', { name: 'Finish' }),
    'As machined'
  )
  await user.click(first.getByRole('button', { name: 'Review request' }))
  await user.click(second.getByRole('button', { name: 'Submit one job' }))
  expect(first.getByRole('button', { name: 'Submitting...' })).toBeDisabled()
  expect(api.writeFactoryJob).toHaveBeenCalledTimes(1)
  await act(async () =>
    result.resolve({ ok: true, job: { id: 'created-job', status: 'new' } })
  )
  expect(
    first.getByRole('link', { name: 'View job created-job' })
  ).toBeVisible()
  expect(
    second.getByRole('link', { name: 'View job created-job' })
  ).toBeVisible()
  await user.click(first.getByRole('button', { name: 'Add Job' }))
  expect(
    second.queryByRole('link', { name: 'View job created-job' })
  ).not.toBeInTheDocument()
  expect(
    second.queryByRole('group', { name: 'bracket.kcl' })
  ).not.toBeInTheDocument()
})

it('blocks reads and writes outside the active account scope', async () => {
  auth.organization.current.value = { id: 'org-id' }
  api.getProject.mockResolvedValue({
    id: 'project-id',
    access: {
      scope: 'organization',
      organization_id: 'other-org',
      can_edit: true,
    },
  })
  const { view } = renderArea()
  expect(await view.findAllByRole('alert')).toHaveLength(2)
  expect(api.loadFactoryOptions).not.toHaveBeenCalled()
  expect(api.loadSavedFiles).not.toHaveBeenCalled()
  expect(api.writeFactoryJob).not.toHaveBeenCalled()
})

it('blocks personal Projects the signed-in user cannot edit', async () => {
  api.getProject.mockResolvedValue({
    id: 'project-id',
    access: { scope: 'personal', can_edit: false },
  })
  const { view } = renderArea()
  expect(await view.findAllByRole('alert')).toHaveLength(2)
  expect(api.loadFactoryOptions).not.toHaveBeenCalled()
  expect(api.writeFactoryJob).not.toHaveBeenCalled()
})

it('lets a teammate revise an organization job from readable saved versions without creating a new job', async () => {
  auth.organization.current.value = { id: 'org-id' }
  api.getProject.mockResolvedValue({
    id: 'project-id',
    access: {
      scope: 'organization',
      organization_id: 'org-id',
      can_edit: false,
    },
  })
  api.loadFactoryOptions.mockResolvedValue({
    materials: ['6061 Aluminum'],
    finishes: ['As machined'],
    addresses: [],
    jobs: [{ id: 'teammate-job', status: 'quoting' }],
    versions: [
      {
        id: 'third-save',
        is_current: true,
        created_at: '2026-12-16T00:00:00Z',
      },
      {
        id: 'second-save',
        is_current: false,
        created_at: '2026-12-15T00:00:00Z',
      },
      {
        id: 'first-save',
        is_current: false,
        created_at: '2026-12-14T00:00:00Z',
      },
    ],
  })
  api.loadSavedFiles.mockResolvedValue({
    models: ['bracket.kcl', 'shaft.kcl'],
    pdfs: [],
  })
  const bracket = {
    path: 'bracket.kcl',
    project_version_id: 'second-save',
    quantity: 3,
    material: '6061 Aluminum',
    finish: 'As machined',
  }
  const shaft = {
    ...bracket,
    path: 'shaft.kcl',
    project_version_id: 'first-save',
    dependencies: ['shared/shaft-profile.kcl'],
    supporting_files: [
      { path: 'shaft-drawing.pdf', project_version_id: 'second-save' },
    ],
  }
  api.loadSubmittedJob.mockResolvedValue({
    id: 'teammate-job',
    status: 'quoting',
    parts: [bracket, shaft],
  })
  api.writeFactoryJob.mockResolvedValue({
    ok: true,
    job: { id: 'teammate-job', status: 'quoting' },
  })
  const user = userEvent.setup()
  const { view } = renderArea()
  const first = within(view.getByRole('region', { name: 'First placement' }))
  const second = within(view.getByRole('region', { name: 'Second placement' }))
  await first.findByRole('option', { name: 'teammate-job (quoting)' })
  expect(
    first.queryByRole('button', { name: 'Add part' })
  ).not.toBeInTheDocument()
  expect(
    first.queryByRole('combobox', { name: 'Saved address' })
  ).not.toBeInTheDocument()
  expect(api.loadFactoryOptions).toHaveBeenCalledWith(
    expect.anything(),
    'org',
    'project-id',
    false
  )
  await user.selectOptions(
    first.getByRole('combobox', { name: 'Manufacturing job' }),
    'teammate-job'
  )
  await user.click(first.getByRole('button', { name: 'Open for revision' }))
  expect(api.loadSubmittedJob).toHaveBeenCalledWith(
    expect.anything(),
    'org',
    'project-id',
    'teammate-job'
  )
  await user.click(
    within(await first.findByRole('group', { name: 'bracket.kcl' })).getByRole(
      'button',
      { name: 'Replace model' }
    )
  )
  await user.click(
    within(second.getByRole('group', { name: 'bracket.kcl' })).getByRole(
      'button',
      { name: 'Replace model' }
    )
  )
  await user.selectOptions(
    second.getByRole('combobox', { name: 'Saved version' }),
    'third-save'
  )
  await second.findByRole('option', { name: 'bracket.kcl' })
  expect(second.getByRole('combobox', { name: 'Model file' })).toHaveValue(
    'bracket.kcl'
  )
  await user.click(
    second.getByRole('button', { name: 'Apply model replacement' })
  )
  expect(
    first.getByRole('button', { name: 'Apply model replacement' })
  ).toBeDisabled()
  expect(
    first.getByText(
      'This part changed in another Area. Choose it again to replace its model.'
    )
  ).toBeVisible()
  await user.click(second.getByRole('button', { name: 'Review revision' }))
  expect(
    second.getByText(
      'Submitting this revision invalidates any existing quotes.'
    )
  ).toBeVisible()
  expect(second.getByText('Saved version first-save')).toBeVisible()
  expect(second.getByText('shaft-drawing.pdf')).toBeVisible()
  await user.click(second.getByRole('button', { name: 'Submit revision' }))
  expect(api.writeFactoryJob).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'project-id',
    [{ ...bracket, project_version_id: 'third-save' }, shaft],
    { owner: 'org', jobId: 'teammate-job' }
  )
  await second.findByRole('link', { name: 'View job teammate-job' })
  expect(
    second.queryByRole('button', { name: 'Add Job' })
  ).not.toBeInTheDocument()
})

async function reviewLocalDraft({ attachDrawing = false } = {}) {
  const { view, switchProject } = renderArea(true)
  const area = within(view.getByRole('region', { name: 'First placement' }))
  const user = userEvent.setup()
  await area.findByRole('option', { name: 'bracket.kcl' })
  await user.selectOptions(
    area.getByRole('combobox', { name: 'Model file' }),
    'bracket.kcl'
  )
  await user.click(area.getByRole('button', { name: 'Add part' }))
  await user.selectOptions(
    area.getByRole('combobox', { name: 'Material' }),
    '6061 Aluminum'
  )
  await user.selectOptions(
    area.getByRole('combobox', { name: 'Finish' }),
    'As machined'
  )
  const quantity = area.getByRole('spinbutton', { name: 'Quantity' })
  await user.clear(quantity)
  await user.type(quantity, '3')
  await user.type(
    area.getByRole('textbox', { name: 'Manufacturing notes' }),
    'Deburr the edges.'
  )
  await user.click(
    area.getByRole('checkbox', { name: 'Request expedited shipping' })
  )
  if (attachDrawing) {
    await user.selectOptions(
      area.getByRole('combobox', { name: 'Model file' }),
      'shaft.kcl'
    )
    await user.click(area.getByRole('button', { name: 'Add part' }))
    const shaft = within(area.getByRole('group', { name: 'shaft.kcl' }))
    await user.selectOptions(
      shaft.getByRole('combobox', { name: 'Material' }),
      '6061 Aluminum'
    )
    await user.selectOptions(
      shaft.getByRole('combobox', { name: 'Finish' }),
      'As machined'
    )
    await user.selectOptions(
      shaft.getByRole('combobox', { name: 'Attach saved PDF' }),
      'drawing.pdf'
    )
  }
  await user.click(area.getByRole('button', { name: 'Review request' }))
  return { area, user, switchProject }
}

const confirmedPersonalCopy = {
  id: 'copy',
  revision: 'saved-id',
  access: { scope: 'personal', can_edit: true },
}
const pinnedPart = {
  path: 'bracket.kcl',
  project_version_id: 'saved-id',
  material: '6061 Aluminum',
  finish: 'As machined',
  quantity: 3,
  notes: 'Deburr the edges.',
}
const confirmedDelivery = {
  delivery: { shipping_address_revision_id: 'address-id', is_expedited: true },
}

it('keeps a local draft through cancellation and pins the confirmed cloud copy', async () => {
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  api.save.mockResolvedValue(confirmedPersonalCopy)
  api.writeFactoryJob.mockResolvedValue({
    ok: true,
    job: { id: 'one', status: 'new' },
  })
  const { area, user } = await reviewLocalDraft()
  expect(confirm).not.toHaveBeenCalled()
  const submit = area.getByRole('button', { name: 'Submit one job' })
  await user.click(submit)
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
  expect(api.save).not.toHaveBeenCalled()
  expect(api.writeFactoryJob).not.toHaveBeenCalled()
  expect(area.getByText('Deburr the edges.')).toBeVisible()
  await user.click(area.getByRole('button', { name: 'Submit one job' }))
  await area.findByText('Job submitted.')
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.writeFactoryJob).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'copy',
    [expect.objectContaining(pinnedPart)],
    confirmedDelivery
  )
})

it('retries a definitely rejected Factory job from the confirmed copy without another Cloud write or confirmation', async () => {
  const confirm = vi.fn().mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  api.save.mockResolvedValue(confirmedPersonalCopy)
  api.writeFactoryJob
    .mockResolvedValueOnce({
      ok: false,
      uncertain: false,
      message: 'Factory rejected the first request.',
    })
    .mockResolvedValueOnce({ ok: true, job: { id: 'one', status: 'new' } })
  const { area, user } = await reviewLocalDraft()
  await user.click(area.getByRole('button', { name: 'Submit one job' }))
  const retry = await area.findByRole('button', { name: 'Retry saved job' })
  expect(area.getByText('Factory rejected the first request.')).toBeVisible()
  expect(api.writeFactoryJob).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'copy',
    [expect.objectContaining(pinnedPart)],
    confirmedDelivery
  )
  const reviewedRequest = structuredClone(
    api.writeFactoryJob.mock.calls[0].slice(1)
  )
  await user.click(retry)
  await area.findByText('Job submitted.')
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.writeFactoryJob).toHaveBeenCalledTimes(2)
  expect(api.writeFactoryJob.mock.calls[1].slice(1)).toEqual(reviewedRequest)
})

it('blocks another submission when Zoo Cloud cannot confirm whether it saved the copy', async () => {
  const confirm = vi.fn().mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  api.save.mockRejectedValueOnce(
    new CloudApiError(503, 'No confirmation received')
  )
  const { area, user } = await reviewLocalDraft()
  await user.click(area.getByRole('button', { name: 'Submit one job' }))
  const recover = await area.findByRole('button', {
    name: 'I checked and no copy appeared',
  })
  expect(area.getAllByText(/Check Zoo Cloud/i)[0]).toBeVisible()
  const repeat = area.queryByRole('button', { name: 'Submit one job' })
  if (repeat) {
    expect(repeat).toBeDisabled()
    await user.click(repeat)
  }
  expect(
    area.queryByRole('button', { name: 'Retry saved job' })
  ).not.toBeInTheDocument()
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.writeFactoryJob).not.toHaveBeenCalled()
  await user.click(recover)
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.writeFactoryJob).not.toHaveBeenCalled()
})

it('requires an explicit choice between two eligible organization libraries before saving a local copy', async () => {
  auth.organization.current.value = { id: 'org-id' }
  const confirm = vi.fn().mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  api.listLibraries.mockResolvedValue([
    { id: 'first', name: 'Main library', org_id: 'org-id', source: 'zds' },
    {
      id: 'selected',
      name: 'Fixture library',
      org_id: 'org-id',
      source: 'zds',
    },
    {
      id: 'other-org-library',
      name: 'Other organization',
      org_id: 'other-org',
      source: 'zds',
    },
  ])
  api.save.mockResolvedValue({
    id: 'org-copy',
    revision: 'org-saved-id',
    library_id: 'selected',
    access: {
      scope: 'organization',
      organization_id: 'org-id',
      can_edit: true,
    },
  })
  api.writeFactoryJob.mockResolvedValue({
    ok: true,
    job: { id: 'org-job', status: 'new' },
  })
  const { area, user } = await reviewLocalDraft()
  const library = await area.findByRole('combobox', {
    name: 'Zoo Cloud library',
  })
  expect(library).toHaveValue('')
  expect(
    within(library).getByRole('option', { name: 'Main library' })
  ).toBeInTheDocument()
  expect(
    within(library).getByRole('option', { name: 'Fixture library' })
  ).toBeInTheDocument()
  expect(
    within(library).queryByRole('option', { name: 'Other organization' })
  ).not.toBeInTheDocument()
  const submit = area.getByRole('button', { name: 'Submit one job' })
  expect(submit).toBeDisabled()
  await user.click(submit)
  expect(confirm).not.toHaveBeenCalled()
  expect(api.save).not.toHaveBeenCalled()
  expect(api.writeFactoryJob).not.toHaveBeenCalled()
  await user.selectOptions(library, 'selected')
  await user.click(submit)
  await area.findByText('Job submitted.')
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('Fixture library')
  )
  expect(api.save).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ libraryId: 'selected' })
  )
  expect(api.writeFactoryJob).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'org-copy',
    [
      expect.objectContaining({
        ...pinnedPart,
        project_version_id: 'org-saved-id',
      }),
    ],
    confirmedDelivery
  )
})

it.each(['projects', 'accounts'])(
  'does not submit a Factory job when the Cloud copy finishes after switching %s',
  async (scope) => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
    const saved = Promise.withResolvers<typeof confirmedPersonalCopy>()
    api.save.mockReturnValue(saved.promise)
    const { area, user, switchProject } = await reviewLocalDraft()
    await user.click(area.getByRole('button', { name: 'Submit one job' }))
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1))
    act(() => {
      if (scope === 'projects') switchProject('/another-local-project')
      else auth.user.value = { id: 'different-user' }
    })
    await area.findByRole('button', { name: 'Review request' })
    await act(async () => saved.resolve(confirmedPersonalCopy))
    expect(api.writeFactoryJob).not.toHaveBeenCalled()
    expect(
      area.queryByRole('button', { name: 'Retry saved job' })
    ).not.toBeInTheDocument()
    act(() => {
      if (scope === 'projects') switchProject('/project')
      else auth.user.value = { id: 'user-id' }
    })
    expect(
      await area.findByRole('button', { name: 'Retry saved job' })
    ).toBeVisible()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(api.writeFactoryJob).not.toHaveBeenCalled()
  }
)

it('pins both local models and their drawing to one acknowledged copy and keeps it closed while Factory is uncertain', async () => {
  auth.organization.current.value = { id: 'org-id' }
  vi.stubGlobal('confirm', vi.fn().mockReturnValue(true))
  api.listLibraries.mockResolvedValue([
    { id: 'main', name: 'Main library', org_id: 'org-id', source: 'zds' },
  ])
  const savedOrgCopy = {
    id: 'org-copy',
    revision: 'org-saved-id',
    library_id: 'main',
    access: {
      scope: 'organization',
      organization_id: 'org-id',
      can_edit: true,
    },
  }
  const saved = Promise.withResolvers<typeof savedOrgCopy>()
  const submitted = Promise.withResolvers<FactoryWriteResult>()
  api.save.mockReturnValue(saved.promise)
  api.writeFactoryJob.mockReturnValue(submitted.promise)
  const { area, user } = await reviewLocalDraft({ attachDrawing: true })
  const submit = area.getByRole('button', { name: 'Submit one job' })
  await waitFor(() => expect(submit).toBeEnabled())
  await user.click(submit)
  await waitFor(() =>
    expect(api.save).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ libraryId: 'main' })
    )
  )
  const libraryReadsBeforeAck = api.listLibraries.mock.calls.length
  await act(async () => saved.resolve(savedOrgCopy))
  expect(api.writeFactoryJob).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'org-copy',
    [
      expect.objectContaining({
        ...pinnedPart,
        project_version_id: 'org-saved-id',
      }),
      expect.objectContaining({
        path: 'shaft.kcl',
        project_version_id: 'org-saved-id',
        material: '6061 Aluminum',
        finish: 'As machined',
        quantity: 1,
        supporting_files: [
          { path: 'drawing.pdf', project_version_id: 'org-saved-id' },
        ],
      }),
    ],
    confirmedDelivery
  )
  expect(
    area.getByRole('button', { name: 'Open saved project' })
  ).toBeDisabled()
  await act(async () =>
    submitted.resolve({
      ok: false,
      message: 'No confirmation from Factory.',
      uncertain: true,
    })
  )
  const open = area.getByRole('button', { name: 'Open saved project' })
  expect(open).toBeDisabled()
  await user.click(open)
  expect(api.navigate).not.toHaveBeenCalled()
  const resolveOutcome = area.getByRole('button', {
    name: 'I checked and no submission appeared',
  })
  await user.click(resolveOutcome)
  expect(area.getByRole('button', { name: 'Open saved project' })).toBeEnabled()
  await user.click(area.getByRole('button', { name: 'Back to edit' }))
  const shaft = within(area.getByRole('group', { name: 'shaft.kcl' }))
  expect(shaft.getByText(/drawing\.pdf/)).toBeVisible()
  expect(shaft.getByText('Saved version org-saved-id')).toBeVisible()
  const quantity = shaft.getByRole('spinbutton', { name: 'Quantity' })
  await user.clear(quantity)
  await user.type(quantity, '4')
  await user.click(area.getByRole('button', { name: 'Review request' }))
  expect(area.getByRole('button', { name: 'Retry saved job' })).toBeEnabled()
  expect(api.listLibraries).toHaveBeenCalledTimes(libraryReadsBeforeAck)
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.writeFactoryJob).toHaveBeenCalledTimes(1)
})
