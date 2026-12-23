import { selectionEntry } from '@src/lib/navigation/selection'
import { useLayoutEffect } from 'react'
import workspaces from '@src/lib/workspaces/registry'
import { globalWorkspaceFor } from '@src/lib/workspaces/registry/globalWorkspace'
import { manufacturingNavigation } from '@src/lib/manufacturing/registry'
import ManufacturingJobs from '@src/lib/manufacturing/ManufacturingJobs'
import { posix } from '@chainner/node-path'
import noopfs from '@src/lib/fs-zds/noopfs'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import type * as CloudApi from '@src/lib/cloudProjects/runtime/api'
import type { checkBodies as checkJobBodies } from '@src/lib/manufacturing/bodyCheck'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type * as KittyCAD from '@kittycad/lib'
import { addresses, Client } from '@kittycad/lib'
import { signal, type Signal } from '@preact/signals-core'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { type Extension, provide, Registry } from 'plankton'
import {
  afterEach,
  assert,
  beforeEach,
  expect,
  onTestFinished,
  vi,
} from 'vitest'
import {
  createFactoryAccount,
  type FactoryAccount,
  type FactoryDraft,
} from '@src/lib/manufacturing/account'
import {
  projectSessionService,
  type ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import editors from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { JobFormView } from '@src/lib/manufacturing/ManufacturingJobs'
import {
  factoryService,
  createJobView,
} from '@src/lib/manufacturing/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { type DraftPart, emptySpecs } from '@src/lib/manufacturing/draft'
import type { Part } from '@src/lib/manufacturing/part'

const { checkBodies } = vi.hoisted(() => ({
  checkBodies: vi.fn<typeof checkJobBodies>(async () => new Map()),
}))
vi.mock('@src/lib/manufacturing/bodyCheck', () => ({ checkBodies }))

const { collectFiles, uploadProject, listCloudProjects } = vi.hoisted(() => ({
  listCloudProjects: vi.fn(),
  collectFiles: vi.fn(),
  uploadProject: vi.fn(),
}))
vi.mock('@src/lib/projectSession/projectFiles', () => ({
  collectProjectFilesForUpload: collectFiles,
}))
vi.mock('@src/lib/cloudProjects/runtime/api', async (original) => ({
  ...(await original<typeof CloudApi>()),
  createRemoteProject: uploadProject,
  listRemoteProjects: listCloudProjects,
}))
vi.mock('@kittycad/lib', async (original) => {
  const sdk = await original<typeof KittyCAD>()
  return {
    ...sdk,
    addresses: {
      ...sdk.addresses,
      verify_user_address: vi.fn<typeof addresses.verify_user_address>(
        async ({ body }) => ({
          status: 'verified' as const,
          postal: body.postal,
        })
      ),
    },
  }
})
export const verify = vi.mocked(addresses.verify_user_address)
export let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/kcClient', () => ({
  createKCClient: (token: string) =>
    new Client({
      token,
      baseUrl: 'https://test.invalid',
      fetch: globalThis.fetch,
    }),
}))

beforeEach(() => {
  registry = new Registry()
})

afterEach(async () => {
  cleanup()
  await registry.dispose()
  checkBodies.mockReset()
  verify.mockReset()
  vi.unstubAllGlobals()
})

export const cloudProjectId = '75869391-7e44-41a5-9064-16cfb0d6147a'

export const jobId = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
export const job = {
  id: jobId,
  created_at: '2026-03-10T12:00:00Z',
  updated_at: '2026-03-12T12:00:00Z',
  status: 'in_production',
}

type QuoteQueries = Pick<
  typeof screen,
  'getByRole' | 'getByLabelText' | 'getByText' | 'findByRole'
>

export function clickButton(
  name: string | RegExp,
  scope: QuoteQueries = screen
) {
  fireEvent.click(scope.getByRole('button', { name }))
}

export function fillField(
  name: string,
  value: string,
  scope: QuoteQueries = screen
) {
  fireEvent.change(scope.getByLabelText(name), { target: { value } })
}

export function chooseSupportingPdf(
  path: string,
  scope: QuoteQueries = screen
) {
  const summary = scope.getByText(/Supporting PDFs \(optional\)/i)
  if (!summary.closest('details')?.open) fireEvent.click(summary)
  return scope.getByRole<HTMLInputElement>('checkbox', { name: path })
}

export async function chooseModel(entry: string, scope: QuoteQueries = screen) {
  fireEvent.change(
    await scope.findByRole('combobox', { name: 'Project Files' }),
    {
      target: { value: entry },
    }
  )
}

// These fixtures include malformed and stale snapshots the editor cannot produce.
export function pendingDraft(part: DraftPart) {
  return {
    parts: [{ id: 'pending', entry: part.entry, part }],
  }
}

export function seedDraft(account: FactoryAccount, fixture: FactoryDraft) {
  const state = account.draft as Signal<FactoryDraft>
  state.value = fixture
}

export function specified(part: Part, notes = ''): DraftPart {
  return {
    ...part,
    specs: { material: 'Aluminum', finish: 'Anodized', quantity: '3', notes },
  }
}

export function fillFactoryShipping() {
  for (const [name, value] of Object.entries({
    Recipient: 'Person',
    Phone: '2025550100',
    'Street address': '100 Sample Street',
    City: 'Example',
    ZIP: '90001',
  })) {
    fillField(name, value)
  }
  fireEvent.change(screen.getByRole('combobox', { name: 'State' }), {
    target: { value: 'CA' },
  })
  fireEvent.click(screen.getByRole('option', { name: 'California (CA)' }))
}

export async function advanceToShipping() {
  fireEvent.click(await screen.findByRole('button', { name: 'Next: Shipping' }))
  return screen.findByLabelText('Recipient')
}

export function testProjects() {
  return createProjectSessionService({ readFile: vi.fn(), writeFile: vi.fn() })
}

export function testCloud() {
  const services = createCloudProjectsServices(
    { ...noopfs.impl, ...posix },
    () => ({ enabled: true, accountId: 'workshop' })
  )
  onTestFinished(() => services.dispose())
  return services.cloud
}

export async function projectQuote(
  projects?: ProjectSessionService,
  savedRevision?: () => string | undefined,
  extensions: readonly Extension[] = []
) {
  const account = createFactoryAccount('test', false, 'Personal')
  onTestFinished(() => account.dispose())
  await registry.configure([
    ...extensions,
    ...(projects ? [editors, provide(projectSessionService, projects)] : []),
    ...(savedRevision
      ? [provide(cloudStorageService, { ...testCloud(), savedRevision })]
      : []),
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, createNavigationService()),
  ])
  const options = { materials: ['Aluminum'], finishes: ['Anodized'] }
  vi.spyOn(account, 'catalog').mockResolvedValue({ ...options, addresses: [] })
  return account
}

export function cloudPart(entry: string): DraftPart {
  return {
    specs: emptySpecs,
    entry,
    source: 'Assembly',
    files: [],
    project: {
      id: cloudProjectId,
      root: '/Assembly',
      version: 'save',
      pdfs: ['detail:rev2.pdf'],
    },
  }
}

export function openAssembly(
  projects: ProjectSessionService,
  {
    root = '/Assembly',
    id = cloudProjectId,
    files = ['pin.kcl', 'pin.step'],
  } = {}
) {
  const opening = projects.openProject({
    contents: {
      name: 'Assembly',
      path: root,
      children: files.map((name) => ({
        name,
        path: root + '/' + name,
        children: null,
      })),
    },
    metadata: { title: 'Assembly', readWriteAccess: true },
    storage: { type: 'cloud', projectId: id },
  })
  const service = registry.required(editorsService)
  return (name: string) => {
    requireSuccess(service.openEditor(root + '/' + name, ''))
    return <JobFormView binding={{ opening, activePath: name }} />
  }
}

export function assemblyResponse(files: string[], revision = 'save') {
  return Response.json({
    id: cloudProjectId,
    title: 'Assembly',
    revision,
    access: { scope: 'personal', can_edit: true },
    files: files.map((relative_path) => ({
      relative_path,
      file_role: 'project_file',
      byte_size: 27,
    })),
  })
}

export async function linkedAreas(files: string[], added: string[] = []) {
  const projects = testProjects()
  const account = await projectQuote(projects)
  if (added.length)
    seedDraft(account, {
      parts: added.map((entry) => specified(cloudPart(entry))),
    })
  const area = openAssembly(projects, { files })
  const panes = (leftFile: string | null = 'pin.kcl') => (
    <>
      <section aria-label="Left Manufacturing Area">
        {leftFile && area(leftFile)}
      </section>
      <section aria-label="Right Manufacturing Area">{area('pin.kcl')}</section>
    </>
  )
  const pane = (name: 'Left' | 'Right') =>
    within(screen.getByRole('region', { name: name + ' Manufacturing Area' }))
  return { panes, pane }
}

export function mockCloudQuote(project: () => Response) {
  const projectPath = '/user/projects/' + cloudProjectId
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === projectPath) return project()
    if (path === '/user/addresses' && init?.method === 'POST')
      return Response.json(
        { id: 'card', revision_id: 'saved-address' },
        { status: 201 }
      )
    if (path === '/user/factory/jobs/job-5')
      return Response.json({ job: { ...job, id: 'job-5', status: 'new' } })
    if (path === '/user/factory/jobs' && init?.method === 'POST')
      return Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  return { request, projectPath }
}

export async function submittedParts(
  jobs: ReadonlyArray<readonly [unknown, RequestInit?]>
): Promise<unknown> {
  expect(jobs).toHaveLength(1)
  const data = jobs[0][1]?.body
  assert.instanceOf(data, FormData, 'Expected a manufacturing job payload')
  const body = data.get('body')
  assert.instanceOf(body, Blob, 'Expected manufacturing job details')
  return JSON.parse(await body.text())
}

export { checkBodies, collectFiles, uploadProject, listCloudProjects }

export const jobExtensions = [workspaces, manufacturingNavigation]

export function ConnectedJobs() {
  useLayoutEffect(() => globalWorkspaceFor(registry).connect(), [])
  return <ManufacturingJobs />
}

export function manufacturingList(id?: string) {
  const router = registry.required(routerService)
  router.commit({
    ...selectionEntry(router.selection.peek()),
    pathname: '/home',
    search: '?workspace=manufacture' + (id ? '&job=' + id : ''),
  })
  return <ConnectedJobs />
}
