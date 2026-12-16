import type * as Kittycad from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { act, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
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
    current: signal(undefined),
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

beforeEach(() => {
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
