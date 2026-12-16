import type * as Kittycad from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { act, cleanup, render, within } from '@testing-library/react'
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
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry: { optional: () => auth } }),
}))
vi.mock('@src/lib/kcClient', () => ({ createKCClient: () => ({}) }))
vi.mock('@src/lib/workspaces/AreaMenu', () => ({ AreaMenu: () => null }))
vi.mock('@src/lib/openWindow', () => ({
  openExternalBrowserIfDesktop: () => undefined,
}))
vi.mock('@src/lib/withBaseURL', () => ({
  withSiteBaseURL: (path: string) => `https://example.test${path}`,
}))

afterEach(cleanup)

beforeEach(() => {
  vi.clearAllMocks()
  auth.organization.current.value = undefined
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

function renderArea() {
  const form = createFactoryForm()
  const controller = new AbortController()
  const opening = {
    signal: controller.signal,
    project: signal<Project>({
      storage: { type: 'cloud', projectId: 'project-id' },
      contents: { name: 'Project', path: '/project', children: [] },
      metadata: { title: 'Project', readWriteAccess: true },
    }),
    files: { read: vi.fn(), readBytes: vi.fn(), write: vi.fn() },
  }
  const props = {
    opening,
    Files: () => null,
    formFor: () => form,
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
  return { view, form }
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
