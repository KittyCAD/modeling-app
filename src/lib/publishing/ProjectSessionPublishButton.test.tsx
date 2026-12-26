import { signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { ProjectHeaderSessionContext } from '@src/lib/projectSession/next/headerContext'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { ComponentProps } from 'react'
import type { PublishDialog } from '@src/lib/publishing/PublishDialog'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { Project } from '@src/lib/projectSession/next/types'
import type { RemoteProjectSummary } from '@src/lib/cloudProjects/runtime/types'
import { editorsService } from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { routerService } from '@src/lib/navigation/registry/contract'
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
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const bindings = vi.hoisted(() => ({ workflow: vi.fn() }))
vi.mock('@src/lib/publishing/projectSessionWorkflow', () => ({
  createProjectSessionPublicationWorkflow: bindings.workflow,
}))
vi.mock('@src/lib/publishing/PublishDialog', () => ({
  PublishDialog: ({ onSubmit }: ComponentProps<typeof PublishDialog>) => (
    <button
      onClick={() => {
        void onSubmit({
          title: 'Bracket',
          description: '',
          categoryIds: ['hardware'],
        })
      }}
    >
      Submit
    </button>
  ),
}))
let registry: Registry
beforeEach(() => {
  vi.clearAllMocks()
  registry = new Registry()
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

async function setup({ available = true, cloudProject = false } = {}) {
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
  bindings.workflow.mockReturnValue({ loadDetails: async () => null, submit })
  const wasm = signal(available ? Promise.resolve({} as ModuleType) : undefined)
  const publishedProjects = signal<readonly RemoteProjectSummary[]>([])
  const cloud = {
    getProjectStatus: vi.fn(async (): Promise<ProjectStatus | null> => null),
    projects: publishedProjects,
  }
  const account = (token: string) =>
    provide(authService, {
      token: signal(token),
      user: signal({ username: 'zoonaut' }),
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
  const hasValidModel = signal(true)
  function Header({ opening }: { opening?: OpenProjectSession }) {
    return (
      <ProjectHeaderSessionContext.Provider
        value={opening ? { session: opening, hasValidModel } : undefined}
      >
        <Component className="" />
      </ProjectHeaderSessionContext.Provider>
    )
  }
  return {
    session,
    projects,
    submit,
    Header,
    hasValidModel,
    publishedProjects,
    getProjectStatus: cloud.getProjectStatus,
    replaceAccount: (token: string) =>
      registry.replace(accountSlot, [account(token)]),
  }
}

it('disables Publish until the active model is ready', async () => {
  const { session, Header, hasValidModel } = await setup()
  hasValidModel.value = false
  render(<Header opening={session} />)
  const publish = screen.getByRole('button', { name: 'Publish' })
  expect(publish).toBeDisabled()
  act(() => {
    hasValidModel.value = true
  })
  expect(publish).toBeEnabled()
})

it('renders and submits the captured session without legacy application state', async () => {
  const { session, submit, Header } = await setup()
  render(<Header opening={session} />)
  fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Submit' }))
  expect(submit).toHaveBeenCalledWith({
    title: 'Bracket',
    description: '',
    categoryIds: ['hardware'],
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

it('clears the old publication badge while the next lookup is pending or fails', async () => {
  const { projects, Header, getProjectStatus } = await setup({
    cloudProject: true,
  })
  const next = Promise.withResolvers<never>()
  getProjectStatus
    .mockResolvedValueOnce({ publicationStatus: 'published' })
    .mockReturnValueOnce(next.promise)

  function CurrentHeader() {
    useSignals()
    return <Header opening={projects.currentSession.value} />
  }
  render(<CurrentHeader />)
  await screen.findByRole('button', { name: 'Published' })

  act(() => {
    projects.openProject({
      contents: { name: 'gear', path: '/project/gear', children: [] },
      metadata: { title: 'Gear', readWriteAccess: true },
      storage: { type: 'cloud', projectId: 'gear' },
    })
  })
  expect(getProjectStatus).toHaveBeenLastCalledWith('gear')
  expect.soft(screen.getByRole('button')).toHaveAccessibleName('Publish')

  const error = vi.spyOn(console, 'error').mockImplementationOnce(() => {})
  await act(async () => next.reject(new Error('Status unavailable')))
  error.mockRestore()
  expect(screen.getByRole('button')).toHaveAccessibleName('Publish')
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
