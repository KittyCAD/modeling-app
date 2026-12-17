import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import type { RemoteProjectSummary } from '@src/lib/cloudProjects/runtime/types'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { routerService } from '@src/registry/contracts/router'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import publishPlugin from '@src/lib/publishing/registry'
import {
  Registry,
  contribute,
  provide,
  slot,
  type CapabilityOf,
} from 'plankton'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const bindings = vi.hoisted(() => ({ workflow: vi.fn() }))
vi.mock('@src/lib/publishing/projectSessionWorkflow', () => ({
  createProjectSessionPublicationWorkflow: bindings.workflow,
}))
const categories = {
  items: [
    {
      id: 'hardware',
      slug: 'hardware',
      display_name: 'Hardware',
      description: 'Hardware projects',
      sort_order: 1,
    },
  ],
  next_page: null,
}
const publicationDetails = {
  projectId: 'bracket',
  publicationStatus: 'draft' as const,
  title: 'Bracket',
  description: 'A mounting bracket.',
  categoryIds: ['hardware'],
  updatedAt: '2026-11-21T00:00:00Z',
}
let registry: Registry
beforeEach(() => {
  vi.clearAllMocks()
  registry = new Registry()
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
  vi.unstubAllGlobals()
})

async function setup({
  available = true,
  cloudProject = false,
  username = 'zoonaut',
} = {}) {
  const projects = createProjectSessionService(testFileOperations)
  const session = projects.openProject({
    contents: { name: 'bracket', path: '/project/bracket', children: [] },
    metadata: { title: 'Bracket', readWriteAccess: true },
    ...(cloudProject
      ? ({
          storage: { type: 'cloud', projectId: 'bracket' },
        } satisfies Partial<Project>)
      : {}),
  })
  const submit = vi.fn(async () => false)
  bindings.workflow.mockReturnValue({
    loadDetails: async () => publicationDetails,
    submit,
  })
  const wasm = signal(available ? Promise.resolve({} as ModuleType) : undefined)
  const publishedProjects = signal<readonly RemoteProjectSummary[]>([])
  const cloud = {
    getProjectStatus: vi.fn(async () => null),
    projects: publishedProjects,
  }
  const account = (token: string) =>
    provide(authService, {
      token: signal(token),
      user: signal({ username }),
      state: signal({ matches: () => false }),
    } as unknown as AuthRegistryService)
  const accountSlot = slot([account('token')])
  await registry.configure([
    publishPlugin,
    accountSlot,
    provide(projectSessionService, projects),
    provide(
      cloudStorageService,
      cloud as unknown as CapabilityOf<typeof cloudStorageService>
    ),
    provide(editorsService, { editors: signal([]) } as unknown as CapabilityOf<
      typeof editorsService
    >),
    provide(editorSaveService, {
      save: vi.fn(),
      adopt: vi.fn(),
    } as unknown as CapabilityOf<typeof editorSaveService>),
    provide(fileOperationsService, testFileOperations),
    provide(routerService, { navigate: vi.fn() } as unknown as CapabilityOf<
      typeof routerService
    >),
    contribute(wasmPromiseFacet, () => wasm.value),
  ])
  const item = registry
    .get(appHeaderEndItemsFacet)
    .find((item) => item.id === 'publish.open')
  if (!item) throw new Error('Publish contribution missing')
  const Component = item.Component
  function Header({ opening }: { opening?: OpenProjectSession }) {
    return (
      <ProjectHeaderSessionContext.Provider value={opening}>
        <Component className="" />
      </ProjectHeaderSessionContext.Provider>
    )
  }
  return {
    session,
    projects,
    submit,
    Header,
    publishedProjects,
    replaceAccount: (token: string) =>
      registry.replace(accountSlot, [account(token)]),
  }
}

it('submits the captured session after a username is saved while the form is open', async () => {
  const { session, submit, Header } = await setup({ username: '' })
  let username: string | undefined
  const getProfile = vi.fn(() => Response.json({ username }))
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith('/user') ? getProfile() : Response.json(categories)
    )
  )

  render(<Header opening={session} />)
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
  await screen.findByRole('checkbox', { name: /Hardware/ })
  expect(getProfile).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('link', { name: 'account settings' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Submit for review' })
  ).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Title*'), {
    target: { value: 'My bracket' },
  })

  username = 'zoonaut'
  fireEvent.focus(window)

  await waitFor(() => {
    expect(
      screen.getByRole('button', { name: 'Submit for review' })
    ).toBeEnabled()
  })
  expect(
    screen.queryByRole('link', { name: 'account settings' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }))
  expect(submit).toHaveBeenCalledWith({
    title: 'My bracket',
    description: publicationDetails.description,
    categoryIds: publicationDetails.categoryIds,
  })
  expect(bindings.workflow).toHaveBeenCalledWith(
    expect.objectContaining({ session, token: 'token' })
  )
})

it('disables publication without the parser and hides it on Home', async () => {
  const { session, Header } = await setup({ available: false })
  const view = render(<Header opening={session} />)
  expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled()
  view.rerender(<Header />)
  expect(
    screen.queryByRole('button', { name: 'Publish' })
  ).not.toBeInTheDocument()
})

it('reflects publication acknowledged by storage after a source navigation', async () => {
  const { session, Header, publishedProjects } = await setup({
    cloudProject: true,
  })
  render(<Header opening={session} />)
  expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument()
  act(() => {
    publishedProjects.value = [
      { id: 'bracket', publication_status: 'pending_review' },
    ]
  })
  expect(
    screen.getByRole('button', { name: 'Pending Review' })
  ).toBeInTheDocument()
})

it('updates for a replacement account while keeping the opening bound to the header', async () => {
  const { session, projects, Header, replaceAccount } = await setup()
  const { rerender } = render(<Header opening={session} />)
  const original = bindings.workflow.mock.lastCall?.[0]
  expect(original?.isCurrent()).toBe(true)
  await act(async () => {
    await replaceAccount('replacement')
  })
  expect(original?.isCurrent()).toBe(false)
  expect(bindings.workflow).toHaveBeenLastCalledWith(
    expect.objectContaining({ session, token: 'replacement' })
  )

  let next: OpenProjectSession | undefined
  act(() => {
    next = projects.openProject(session.project.peek())
  })
  expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull()
  rerender(<Header opening={next} />)
  expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument()
})
