import { zookeeperQuickPromptService } from '@src/lib/zookeeper/registry/contract'
import type { App } from '@src/lib/app'
import { projectAreas } from '@src/lib/designAreas/registry'
import { posix } from '@chainner/node-path'
import noopfs from '@src/lib/fs-zds/noopfs'
import { createCloudProjectsServices } from '@src/lib/cloudProjects/service'
import type * as CloudApi from '@src/lib/cloudProjects/runtime/api'
import type { checkBodies as checkJobBodies } from '@src/lib/manufacturing/bodyCheck'
import {
  EngineUnavailableError,
  foreignImportMessage,
  MultipleSolidsError,
  type ModelFile,
  type Part,
} from '@src/lib/manufacturing/part'
import { modelingStatusItemsFacet } from '@src/lib/kcl/registry/contract'
import { FactoryShortcut } from '@src/lib/manufacturing/FactoryShortcut'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type * as KittyCAD from '@kittycad/lib'
import { addresses, Client, type ProjectAccessResponse } from '@kittycad/lib'
import { signal, type Signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { contribute, type Extension, provide, Registry, slot } from 'plankton'
import ModalContainer from 'react-modal-promise'
import { onTestFinished, afterEach, expect, it, vi } from 'vitest'
import {
  createMemoryRouter,
  MemoryRouter,
  RouterProvider,
} from 'react-router-dom'
import {
  createFactoryAccount,
  type FactoryDraft,
  type FactoryAccount,
} from '@src/lib/manufacturing/account'
import { savedPart } from '@src/lib/manufacturing/project'
import {
  projectSessionService,
  type ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import workspaces from '@src/lib/workspaces/registry'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { apiProjectLibraries } from '@src/lib/cloudProjects/apiProjectLibraries'
import { projectLibraryTypesFacet } from '@src/registry/contracts/projectLibraries'
import { area } from '@src/lib/workspaces/presets'
import ManufacturingJobs from '@src/lib/manufacturing/ManufacturingJobs'
import editors from '@src/lib/editors/registry'
import {
  editorCapabilityFacet,
  editorsService,
} from '@src/lib/editors/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { createEditorSave } from '@src/lib/save/save'
import { requireSuccess } from '@src/lib/editors/testViews'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { JobFormView } from '@src/lib/manufacturing/FactoryArea'
import manufacture from '@src/lib/manufacturing/registry'
import {
  factoryService,
  createJobView,
} from '@src/lib/manufacturing/registry/contract'
import {
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  areaChoices,
  resolveWorkspace,
  workspaceAreas,
} from '@src/lib/workspaces/matching'
import {
  createArrangement,
  leaves,
  validLayout,
} from '@src/lib/workspaces/layout'
import { emptyStatus } from '@src/lib/workspaces/status'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import {
  partsOf,
  pendingPartsOf,
  type DraftPart,
  emptySpecs,
} from '@src/lib/manufacturing/draft'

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
const verify = vi.mocked(addresses.verify_user_address)
let registry: Registry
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

afterEach(async () => {
  cleanup()
  await registry?.dispose()
  checkBodies.mockReset()
  verify.mockReset()
  vi.unstubAllGlobals()
})

it('installs one removable Manufacture workspace without taking over file links', async () => {
  registry = new Registry()
  const extensions = slot([])
  await registry.configure([projectAreas, extensions])
  const definitions = registry.observe(workspaceDefinitionsFacet)
  const areas = registry.observe(workspaceAreasFacet)
  const project = { kind: 'cloud' as const, id: 'project' }
  for (let i = 0; i < 2; i++) {
    await registry.replace(extensions, manufacture)
    expect(areas.value.map((area) => area.id)).toEqual(['cad', 'manufacturing'])
    for (const id of ['home', 'modeling', 'code']) {
      const available = areaChoices(
        areas.value,
        id === 'home' ? 'global' : 'file',
        []
      ).choices.map(({ id }) => id)
      expect(available).toContain('manufacturing')
      expect(available).toContain('cad')
    }
    const compatible = areaChoices(areas.value, 'file', [])
    expect(compatible.choices.map((item) => item.id)).not.toContain(
      'factory.part'
    )
    expect(compatible.choices.map((item) => item.id)).not.toContain(
      'factory.jobs'
    )
    const home = resolveWorkspace(definitions.value, {
      tab: { scope: 'global' },
    })
    expect(home?.id).toBe('manufacture')
    const projectWorkspace = resolveWorkspace(
      definitions.value,
      {
        tab: { scope: 'project', project },
      },
      'manufacture'
    )
    expect(projectWorkspace).toBe(home)
    const expectedLayout = {
      direction: 'horizontal',
      sizes: [26, 34, 40],
      children: [
        { areaId: 'cad' },
        { areaId: 'viewer', scope: 'file' },
        { areaId: 'manufacturing' },
      ],
    }
    expect(home?.layout).toMatchObject(expectedLayout)
    expect(definitions.value).toHaveLength(1)
    if (!home) throw new Error('Missing Manufacture layout')
    expect(validLayout(home.layout)).toBe(true)
    for (const path of ['main.kcl', 'bracket.STEP', 'README.md']) {
      const tab = { scope: 'file' as const, file: { path, project } }
      expect(resolveWorkspace(definitions.value, { tab }, 'manufacture')).toBe(
        home
      )
      expect(resolveWorkspace(definitions.value, { tab })).toBeUndefined()
    }
    await registry.replace(extensions, [])
    expect(areas.value.map((area) => area.id)).toEqual(['cad'])
    expect(definitions.value).toEqual([])
    expect(registry.optional(factoryService)).toBeUndefined()
  }
})

it('adds the viewer only to the original saved Manufacture layout', async () => {
  registry = new Registry()
  await registry.configure([manufacture])
  const [{ workspace }] = registry.get(workspaceDefinitionsFacet)
  const original = {
    kind: 'split',
    id: 'manufacture',
    direction: 'horizontal',
    sizes: [60, 40],
    children: [area('cad', 'global'), area('manufacturing', 'global')],
  }
  function restore(root: typeof original, removedAreas?: string[]) {
    const storage = {
      getItem: () =>
        JSON.stringify({
          version: 4,
          workspace: workspace.id,
          defaultVersion: 1,
          root,
          removedAreas,
          statusBar: emptyStatus,
        }),
      setItem: vi.fn(),
    }
    const arrangement = createArrangement(workspace, undefined, storage)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(arrangement.problem.value).toBeUndefined()
    return arrangement.get()
  }
  expect(restore(original)).toEqual(workspace.layout)
  const resized = { ...original, sizes: [48, 52] }
  expect(restore(resized)).toEqual(resized)
  expect(restore(original, ['viewer'])).toEqual(original)
})

it('keeps placed Manufacture panes in saved and shared workspace copies', async () => {
  registry = new Registry()
  await registry.configure([manufacture])
  const defs = registry.get(workspaceDefinitionsFacet)
  const areas = registry.get(workspaceAreasFacet)
  for (const { workspace } of defs) {
    const custom = {
      ...workspace,
      id: 'user.' + workspace.defaultScope + '.quote',
    }
    const layout = createArrangement(custom).get()
    for (const copy of [
      custom.id,
      'shared.' + workspace.defaultScope + '.quote',
    ]) {
      const included = areaChoices(
        workspaceAreas(areas, copy),
        workspace.defaultScope,
        []
      ).choices.map((item) => item.id)
      for (const { areaId } of leaves(layout)) {
        if (areas.some((item) => item.id === areaId))
          expect(included).toContain(areaId)
      }
    }
  }
})

it('summarizes local models in Review without showing snapshot details or checking bodies', async () => {
  const account = await projectQuote()
  const entry = 'arm.kcl'
  const part: Part = {
    entry,
    project: { root: '/Assembly', pdfs: [] },
    source: 'Assembly',
    files: [
      { path: entry, data: new Blob(['saved contents']) },
      { path: 'arm-shape.kcl', data: new Blob(['saved helper']) },
    ],
  }
  seedDraft(account, { parts: [specified(part)] })
  render(<JobFormView />)
  const source = () =>
    screen.getByRole('heading', { name: 'Project: Assembly' })
  expect(source()).toBeVisible()
  await advanceToShipping()
  expect(source()).toBeVisible()
  fillFactoryShipping()
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(source()).toBeVisible()
  expect(screen.getByText('Local')).toBeVisible()
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.getByText(entry)).toBeVisible()
  expect(screen.getByText('Aluminum')).toBeVisible()
  expect(screen.getByText('Anodized')).toBeVisible()
  expect(
    screen.getByText(
      'Zoo Manufacturing will use the latest saved version of your project when you submit.'
    )
  ).toBeVisible()
  expect(screen.queryByText(/bytes/i)).toBeNull()
  expect(screen.queryByText('arm-shape.kcl')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(checkBodies).not.toHaveBeenCalled()
})

type QuoteQueries = Pick<
  typeof screen,
  'getByRole' | 'getByLabelText' | 'getByText' | 'findByRole'
>

function clickButton(name: string | RegExp, scope: QuoteQueries = screen) {
  fireEvent.click(scope.getByRole('button', { name }))
}

function fillField(name: string, value: string, scope: QuoteQueries = screen) {
  fireEvent.change(scope.getByLabelText(name), { target: { value } })
}

function chooseSupportingPdf(path: string, scope: QuoteQueries = screen) {
  const summary = scope.getByText(/Supporting PDFs \(optional\)/i)
  if (!summary.closest('details')?.open) fireEvent.click(summary)
  return scope.getByRole<HTMLInputElement>('checkbox', { name: path })
}

async function chooseModel(entry: string, scope: QuoteQueries = screen) {
  fireEvent.change(
    await scope.findByRole('combobox', { name: 'Project Files' }),
    {
      target: { value: entry },
    }
  )
}

// These fixtures include malformed and stale snapshots the editor cannot produce.
function pendingDraft(part: DraftPart) {
  return {
    parts: [{ id: 'pending', entry: part.entry, part }],
  }
}

function seedDraft(account: FactoryAccount, fixture: FactoryDraft) {
  const state = account.draft as Signal<FactoryDraft>
  state.value = fixture
}

function specified(part: Part, notes = ''): DraftPart {
  return {
    ...part,
    specs: { material: 'Aluminum', finish: 'Anodized', quantity: '3', notes },
  }
}

function fillFactoryShipping() {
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

async function advanceToShipping() {
  fireEvent.click(await screen.findByRole('button', { name: 'Next: Shipping' }))
  return screen.findByLabelText('Recipient')
}

function testProjects() {
  return createProjectSessionService({ readFile: vi.fn(), writeFile: vi.fn() })
}

function testCloud() {
  const services = createCloudProjectsServices(
    { ...noopfs.impl, ...posix },
    () => ({ enabled: true, accountId: 'workshop' })
  )
  onTestFinished(() => services.dispose())
  return services.cloud
}

async function projectQuote(
  projects?: ProjectSessionService,
  savedRevision?: () => string | undefined,
  extensions: readonly Extension[] = []
) {
  registry = new Registry()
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
    provide(routerService, createRouterRegistryService()),
  ])
  const options = { materials: ['Aluminum'], finishes: ['Anodized'] }
  vi.spyOn(account, 'catalog').mockResolvedValue({ ...options, addresses: [] })
  return account
}

function cloudPart(entry: string): DraftPart {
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

function openAssembly(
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

function assemblyResponse(files: string[], revision = 'save') {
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

it('never presents a historical cloud version as a local model for a new quote', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const opening = projects.openProject({
    contents: {
      name: 'Assembly',
      path: '/versions/save-1',
      children: [
        { name: 'main.kcl', path: '/versions/save-1/main.kcl', children: null },
      ],
    },
    metadata: { title: 'Assembly', readWriteAccess: false },
    version: {
      origin: { type: 'cloud', projectId: cloudProjectId },
      versionId: 'save-1',
      label: 'saved',
      signal: new AbortController().signal,
      caseSensitive: true,
    },
  })
  render(<JobFormView binding={{ opening }} />)
  await waitFor(() =>
    expect(screen.queryByText(/Loading Zoo Manufacturing options/)).toBeNull()
  )
  expect(screen.queryByText('Local')).toBeNull()
  expect(screen.queryByRole('option', { name: 'main.kcl' })).toBeNull()
  expect(screen.getByText(/open the latest version/i)).toBeVisible()
  expect(account.draft.peek()).toEqual({})
  expect(checkBodies).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens each part in an empty card and only commits explicitly added models', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const files = [
    'pin.kcl',
    'bracket.kcl',
    'spacer.kcl',
    'dimension.pdf',
    'pin.step',
  ]
  const area = openAssembly(projects, { files })
  const request = vi.fn<typeof fetch>(async () => assemblyResponse(files))
  vi.stubGlobal('fetch', request)
  render(area('pin.kcl'))
  const picker = () => screen.getByRole('combobox', { name: 'Project Files' })
  const choose = (entry: string) =>
    fireEvent.change(picker(), { target: { value: entry } })
  const next = () => screen.getByRole('button', { name: 'Next: Shipping' })
  const add = await screen.findByRole('button', { name: 'Add a Part' })
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  fireEvent.click(add)
  expect(add).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled()
  expect(
    await screen.findByRole('combobox', { name: 'Project Files' })
  ).toHaveValue('')
  expect(screen.queryByRole('option', { name: 'pin.step' })).toBeNull()
  expect(screen.queryByLabelText('Material')).toBeNull()
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  expect(next()).toBeEnabled()
  expect(request).not.toHaveBeenCalled()
  expect(partsOf(account.draft.peek())).toHaveLength(0)

  choose('pin.kcl')
  await screen.findByLabelText('Material')
  expect(screen.queryByRole('button', { name: 'Edit pin.kcl' })).toBeNull()
  expect(partsOf(account.draft.peek())).toHaveLength(0)
  expect(next()).toBeEnabled()
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '3')
  fillField('Notes (optional)', 'Deburr edges')
  fireEvent.click(chooseSupportingPdf('dimension.pdf'))
  clickButton('Done')
  const first = await screen.findByRole('button', { name: 'Edit pin.kcl' })
  expect(first).toBeVisible()
  expect(first.closest('li')).toHaveTextContent('Deburr edges')
  expect(first.closest('li')).toHaveTextContent('dimension.pdf')
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  clickButton('Add a Part')
  expect(picker()).toHaveFocus()
  clickButton('Cancel')
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  clickButton('Add a Part')
  expect(picker()).toHaveValue('')
  expect(screen.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
  expect(screen.getByRole('option', { name: 'bracket.kcl' })).toBeEnabled()
  expect(screen.queryByLabelText('Material')).toBeNull()

  choose('bracket.kcl')
  await screen.findByLabelText('Material')
  clickButton('Next: Shipping')
  expect(screen.getByLabelText('Material')).toHaveFocus()
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  clickButton('Done')
  await screen.findByRole('button', { name: 'Edit bracket.kcl' })

  clickButton('Edit pin.kcl')
  expect(await screen.findByLabelText('Quantity')).toHaveValue(3)
  expect(first.closest('li')).toContainElement(
    screen.getByLabelText('Quantity')
  )
  expect(first.closest('li')).toContainElement(
    screen.getByRole('button', { name: 'Update Part' })
  )
  expect(screen.getAllByText('pin.kcl')).toHaveLength(1)
  expect(screen.getByLabelText('Notes (optional)')).toHaveValue('Deburr edges')
  fillField('Quantity', '7')
  clickButton('Next: Shipping')
  expect(await screen.findByRole('alert')).toHaveTextContent(/save or cancel/i)
  clickButton('Edit bracket.kcl')
  expect(await screen.findByRole('dialog')).toHaveTextContent('pin.kcl')
  const keep = screen.getByRole('button', { name: 'Keep editing' })
  await waitFor(() => expect(keep).toHaveFocus())
  fireEvent.click(keep)
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)
  clickButton('Edit bracket.kcl')
  clickButton('Save and continue')
  expect(screen.getByLabelText('Quantity')).toHaveValue(1)
  clickButton('Edit pin.kcl')
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)

  await advanceToShipping()
  expect(screen.getAllByLabelText('Recipient')).toHaveLength(1)
  expect(screen.queryByLabelText('Quantity')).toBeNull()
  fillFactoryShipping()
  fireEvent.click(screen.getByLabelText('Request expedited shipping'))
  clickButton('Back')
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /1\s*Parts/
  )
  clickButton('Remove bracket.kcl')
  clickButton('Add a Part')
  expect(screen.queryByRole('button', { name: 'Edit bracket.kcl' })).toBeNull()
  expect(screen.getByRole('option', { name: 'bracket.kcl' })).toBeEnabled()
  expect(screen.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
  choose('spacer.kcl')
  await screen.findByLabelText('Material')
  clickButton('Next: Shipping')
  clickButton('Cancel')
  expect(screen.queryByRole('combobox', { name: 'Project Files' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Edit spacer.kcl' })).toBeNull()
  expect(await advanceToShipping()).toHaveValue('Person')
  expect(screen.getByLabelText('Request expedited shipping')).toBeChecked()
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
})

it.each(['Cancel', 'Done'])(
  'keeps incomplete cards in insertion order and focuses the first missing field before %s',
  async (action) => {
    const projects = testProjects()
    const account = await projectQuote(projects)
    const files = ['pin.kcl', 'bracket.kcl']
    const area = openAssembly(projects, { files })
    const response = Promise.withResolvers<Response>()
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>(async () => assemblyResponse(files))
        .mockReturnValueOnce(response.promise)
    )
    render(area('pin.kcl'))
    fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('pin.kcl')
    expect(await screen.findByText('Analyzing…')).toBeVisible()
    clickButton('Add a Part')
    expect(screen.queryByRole('button', { name: 'Add a Part' })).toBeNull()
    const second = within(screen.getByRole('form', { name: 'New part' }))
    expect(second.queryByRole('option', { name: 'pin.kcl' })).toBeNull()
    await act(async () => response.resolve(assemblyResponse(files)))
    const first = within(await screen.findByRole('form', { name: 'pin.kcl' }))
    await first.findByLabelText('Material')
    fillField('Material', 'Aluminum', first)
    fireEvent.click(
      first
        .getByLabelText('Material')
        .closest('details')!
        .querySelector('summary')!
    )
    await chooseModel('bracket.kcl', second)
    await second.findByLabelText('Material')
    fillField('Material', 'Aluminum', second)
    fillField('Finish', 'Anodized', second)
    expect(screen.getByText('Ready')).toBeVisible()
    expect(screen.queryByText('Complete')).toBeNull()
    expect(screen.getByText('2 remaining')).toBeVisible()
    clickButton('Done', second)
    const rows = () =>
      within(
        screen.getByRole('list', { name: 'Parts in this job' })
      ).getAllByRole('listitem')
    expect(rows()[0]).toHaveTextContent('pin.kclIncomplete')
    expect(rows()[1]).toHaveTextContent('bracket.kclQty')
    expect(screen.getByText('1 remaining')).toBeVisible()
    expect(partsOf(account.draft.peek()).map((part) => part.entry)).toEqual([
      'bracket.kcl',
    ])
    clickButton('Next: Shipping')
    expect(first.getByLabelText('Finish')).toHaveFocus()
    expect(first.getByLabelText('Material')).toHaveValue('Aluminum')
    fillField('Finish', 'Anodized', first)
    clickButton('Next: Shipping')
    expect(first.getByRole('button', { name: 'Done' })).toHaveFocus()
    clickButton(action, first)
    if (action === 'Cancel') {
      expect(screen.getByRole('button', { name: 'Add a Part' })).toBeEnabled()
    }
    if (action === 'Done') {
      expect(rows()[0]).toHaveTextContent('pin.kclQty')
      expect(rows()[1]).toHaveTextContent('bracket.kclQty')
      clickButton('Edit pin.kcl')
      fillField('Quantity', '4')
      clickButton('Update Part')
      expect(rows()[0]).toHaveTextContent('pin.kclQty 4')
      expect(partsOf(account.draft.peek()).map((part) => part.entry)).toEqual(
        files
      )
    }
    expect(screen.queryByText(/remaining$/)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Edit bracket.kcl' })
    ).toBeVisible()
    expect(screen.queryByLabelText('Material')).toBeNull()
  }
)

async function linkedAreas(files: string[], added: string[] = []) {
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

it('shows custom notes errors on the field and clears them when corrected', async () => {
  const account = await projectQuote()
  const other = 'Other (please specify in notes below)'
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum', other],
    finishes: ['Anodized', other],
    addresses: [],
  })
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [specified(cloudPart('pin.kcl'))],
  })
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  fillField('Finish', other)
  const notes = screen.getByLabelText<HTMLTextAreaElement>('Notes (required)')
  expect(notes.validationMessage).toMatch(/custom finish/)
  fillField('Material', other)
  for (const value of ['', '   ', '\t', '\n', ' \t\n']) {
    fillField('Notes (required)', value)
    expect(notes.validationMessage).toBe(
      "Describe the custom material and finish in the part notes. Blank spaces don't count toward a description."
    )
  }
  fillField('Notes (required)', 'Brass with a brushed finish')
  expect(notes).toBeValid()
  fillField('Notes (required)', ' ')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  expect(notes).toBeValid()
})

it.each(['Keep submitted version', 'Update model'])(
  'flags only changed KCL and preserves the unaffected pins: %s',
  async (action) => {
    const account = await projectQuote()
    const plate = specified(cloudPart('plate.kcl'))
    const pin = specified(cloudPart('pin.kcl'), 'Deburr')
    plate.project.root = ''
    pin.project.root = ''
    pin.drawings = [{ path: 'detail.pdf', version: 'drawing-save' }]
    const parts = [plate, pin]
    seedDraft(account, {
      jobId,
      jobVersionId: 'job-save',
      parts,
      submittedParts: parts,
    })
    const files = ['pin.kcl', 'plate.kcl', 'detail.pdf']
    const { request } = mockCloudQuote(() =>
      assemblyResponse(files, 'next-save')
    )
    request
      .mockResolvedValueOnce(assemblyResponse(files, 'next-save'))
      .mockResolvedValueOnce(
        Response.json({
          id: 'save',
          files: files.map((relative_path) => ({
            relative_path,
            file_role: 'project_file',
            byte_size: relative_path === 'pin.kcl' ? 10 : 27,
          })),
        })
      )
    render(<JobFormView />)
    const warning = await screen.findByText('Model has changed')
    expect(warning.closest('li')).toHaveTextContent('pin.kcl')
    expect(screen.queryByRole('button', { name: 'Update model' })).toBeNull()
    clickButton('Edit pin.kcl')
    fillField('Quantity', '7')
    if (action === 'Keep submitted version') {
      clickButton(action)
      expect(screen.queryByText('Model has changed')).toBeNull()
      clickButton('Update Part')
      expect(checkBodies).not.toHaveBeenCalled()
      expect(partsOf(account.draft.peek())[1]).toMatchObject({
        project: { version: 'save' },
        specs: { quantity: 7 },
        drawings: pin.drawings,
      })
      return
    }
    checkBodies.mockImplementationOnce(
      async (_, __, [part]) => new MultipleSolidsError(part)
    )
    clickButton('Update model')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'multiple solid bodies'
    )
    expect(account.draft.peek().parts).toBe(parts)
    clickButton('Update model')
    await screen.findByRole('button', { name: 'Keep' })
    expect(screen.queryByText('Model has changed')).toBeNull()
    expect(screen.getByLabelText('Quantity')).toHaveValue(7)
    expect(account.draft.peek().parts).toBe(parts)
    clickButton('Keep')
    clickButton('Update Part')
    expect(account.draft.peek().parts).toMatchObject([
      plate,
      {
        project: { version: 'next-save' },
        specs: { quantity: 7, notes: 'Deburr' },
        drawings: [{ path: 'detail.pdf', version: 'drawing-save' }],
      },
    ])
    expect(checkBodies).toHaveBeenCalledTimes(2)
    expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
      false
    )
  }
)

it('updates revision specs inline without repinning the model or its drawing', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects)
  const pin = specified(cloudPart('pin.kcl'))
  pin.drawings = [{ path: 'detail.pdf', version: 'drawing-save' }]
  const submittedParts = [pin]
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: submittedParts,
    submittedParts,
  })
  const files = ['pin.kcl', 'bracket.kcl', 'detail.pdf']
  mockCloudQuote(() => assemblyResponse(files, 'later-save'))
  render(openAssembly(projects, { files })('pin.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  expect(screen.queryByRole('button', { name: 'Remove pin.kcl' })).toBeNull()
  fillField('Quantity', '7')
  clickButton('Replace model')
  await chooseModel('bracket.kcl')
  clickButton('Use this model')
  await screen.findByRole('button', { name: 'Keep' })
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)
  expect(account.draft.peek().parts).toBe(submittedParts)
  clickButton('Cancel')
  clickButton('Edit pin.kcl')
  expect(screen.getByLabelText('Quantity')).toHaveValue(3)
  fillField('Quantity', '7')
  clickButton('Update Part')
  clickButton('Add a Part')
  await chooseModel('bracket.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  clickButton('Done')
  clickButton('Update job for review')
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(account.draft.peek().order?.parts).toMatchObject([
    {
      entry: 'pin.kcl',
      specs: { quantity: 7 },
      project: { version: 'save' },
      drawings: pin.drawings,
    },
    { entry: 'bracket.kcl', project: { version: 'later-save' } },
  ])
})

it('protects invalid and stale edits when switching parts', async () => {
  const files = ['pin.kcl', 'bracket.kcl']
  const { panes, pane } = await linkedAreas(files, files)
  render(panes())
  const left = pane('Left')
  const right = pane('Right')
  fireEvent.click(await left.findByRole('button', { name: 'Edit pin.kcl' }))
  fillField('Quantity', '0', left)
  clickButton('Edit bracket.kcl', left)
  clickButton('Save and continue')
  expect(left.getByLabelText('Quantity')).toBeInvalid()
  clickButton('Edit bracket.kcl', left)
  clickButton('Discard changes')
  expect(left.getByLabelText('Quantity')).toHaveValue(3)
  clickButton('Edit pin.kcl', left)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(left.getByLabelText('Quantity')).toHaveValue(3)
  fillField('Quantity', '4', right)
  const quantity = right.getByLabelText('Quantity')
  clickButton('Edit bracket.kcl', left)
  expect(screen.getByRole('dialog')).toBeVisible()
  fireEvent.change(quantity, { target: { value: '8' } })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(left.getByLabelText('Quantity')).toHaveValue(8)
})

it('drops a revision warning when the rejected model is removed', async () => {
  const account = await projectQuote()
  const pair = specified(cloudPart('pair.kcl'))
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [
      specified(cloudPart('pin.kcl')),
      pair,
      specified(cloudPart('arm.kcl')),
    ],
  })
  render(<JobFormView />)
  checkBodies.mockResolvedValueOnce(new MultipleSolidsError(pair))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Update job for review' })
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('pair.kcl')
  clickButton('Remove arm.kcl')
  expect(screen.getByRole('alert')).toHaveTextContent('pair.kcl')
  clickButton('Remove pair.kcl')
  expect(screen.queryByRole('alert')).toBeNull()

  checkBodies.mockResolvedValueOnce(
    new EngineUnavailableError(cloudPart('pin.kcl'))
  )
  clickButton('Update job for review')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'temporarily unavailable'
  )

  const other = render(<JobFormView />)
  const pane = within(other.container)
  fireEvent.click(
    await pane.findByRole('button', { name: 'Update job for review' })
  )
  const response =
    Promise.withResolvers<Awaited<ReturnType<typeof account.submit>>>()
  vi.spyOn(account, 'submit').mockReturnValueOnce(response.promise)
  fireEvent.click(await pane.findByRole('button', { name: 'Submit revision' }))
  other.unmount()
  const reopened = render(<JobFormView />)
  await act(async () =>
    response.resolve({ kind: 'rejected', message: 'Check the revision' })
  )
  expect(await screen.findAllByText('Check the revision')).toHaveLength(2)
  fireEvent.click(
    within(reopened.container).getByRole('button', {
      name: 'Edit part details',
    })
  )
  expect(screen.queryByText('Check the revision')).toBeNull()
  expect(screen.queryAllByRole('alert')).toHaveLength(0)
})

it('keeps unavailable revision choices visible until both are explicitly replaced', async () => {
  const account = await projectQuote()
  const first = specified(cloudPart('plate.kcl'))
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [
      {
        ...first,
        specs: {
          ...first.specs,
          material: 'Retired metal',
          finish: 'Retired finish',
        },
      },
      specified(cloudPart('pin.kcl')),
    ],
  })
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  fillField('Quantity', '8')
  expect(
    screen.getByRole('button', { name: 'Update job for review' })
  ).toBeDisabled()
  clickButton('Update Part')
  clickButton('Update job for review')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /plate.kcl.*material and finish/
  )
  expect(account.draft.peek().order).toBeUndefined()
  clickButton('Edit plate.kcl')
  expect(screen.getByLabelText('Material')).toHaveValue('Retired metal')
  expect(screen.getByLabelText('Finish')).toHaveValue('Retired finish')
  fillField('Material', 'Aluminum')
  clickButton('Update Part')
  expect(account.draft.peek().order).toBeUndefined()
  fillField('Finish', 'Anodized')
  clickButton('Update Part')
  await waitFor(() =>
    expect(partsOf(account.draft.peek())[0].specs).toMatchObject({
      material: 'Aluminum',
      finish: 'Anodized',
    })
  )
  clickButton('Update job for review')
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(
    account.draft.peek().order?.parts.map((part) => part.specs)
  ).toMatchObject([
    { material: 'Aluminum', finish: 'Anodized', quantity: 3 },
    { quantity: 8 },
  ])
})

it('uses the exact model path when two filenames differ only in whitespace', async () => {
  const entry = 'plate  A.kcl'
  const files = ['pin.kcl', 'plate A.kcl', entry]
  const { panes, pane } = await linkedAreas(files)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => assemblyResponse(files))
  )
  render(panes())
  const left = pane('Left')
  fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
  const picker = await left.findByRole<HTMLSelectElement>('combobox', {
    name: 'Project Files',
  })
  expect(
    Array.from(picker.options, (option) => option.getAttribute('value'))
  ).toContain(entry)
  await chooseModel(entry, left)
  await left.findByLabelText('Material')
  expect(picker).toHaveValue(entry)
})

it('shares pending part specs across Areas and blocks Shipping while either Area has unsaved edits', async () => {
  const files = ['pin.kcl', 'dimensions.pdf']
  const { panes, pane } = await linkedAreas(files)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => assemblyResponse(files))
  )
  const first = render(panes())
  fireEvent.click(
    await pane('Left').findByRole('button', { name: 'Add a Part' })
  )
  await chooseModel('pin.kcl', pane('Left'))
  await pane('Left').findByLabelText('Material')
  fillField('Material', 'Aluminum', pane('Left'))
  fillField('Finish', 'Anodized', pane('Left'))
  fillField('Quantity', '7', pane('Left'))
  fillField('Notes (optional)', 'Deburr edges', pane('Right'))
  fireEvent.click(chooseSupportingPdf('dimensions.pdf', pane('Left')))
  expect(
    pane('Right').getByRole('combobox', { name: 'Project Files' })
  ).toHaveValue('pin.kcl')
  expect(pane('Right').getByLabelText('Quantity')).toHaveValue(7)
  expect(pane('Left').getByLabelText('Notes (optional)')).toHaveValue(
    'Deburr edges'
  )
  expect(chooseSupportingPdf('dimensions.pdf', pane('Right'))).toBeChecked()
  expect(screen.queryByRole('button', { name: 'Edit pin.kcl' })).toBeNull()

  first.unmount()
  render(panes())
  expect(await pane('Right').findByLabelText('Quantity')).toHaveValue(7)
  expect(pane('Right').getByLabelText('Notes (optional)')).toHaveValue(
    'Deburr edges'
  )
  expect(chooseSupportingPdf('dimensions.pdf', pane('Right'))).toBeChecked()
  clickButton('Done', pane('Right'))
  const row = await pane('Left').findByRole('button', { name: 'Edit pin.kcl' })
  expect(row.closest('li')).toHaveTextContent('dimensions.pdf')
  expect(
    screen.queryAllByRole('combobox', { name: 'Project Files' })
  ).toHaveLength(0)
  expect(screen.getAllByText('All KCL models are in this job.')).toHaveLength(2)
  fireEvent.click(row)
  fillField('Quantity', '12', pane('Left'))
  expect(pane('Right').getByLabelText('Quantity')).toHaveValue(12)
  clickButton('Next: Shipping', pane('Right'))
  expect(await pane('Right').findByRole('alert')).toHaveTextContent(
    /save or cancel/i
  )
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  expect(pane('Left').getByLabelText('Quantity')).toHaveValue(12)
  clickButton('Update Part', pane('Left'))
  expect(pane('Right').queryByRole('alert')).toBeNull()
  clickButton('Edit pin.kcl', pane('Left'))
  fillField('Quantity', '7', pane('Right'))
  fillField('Quantity', '12', pane('Right'))
  clickButton('Next: Shipping', pane('Left'))
  await waitFor(() =>
    expect(screen.getAllByLabelText('Recipient')).toHaveLength(2)
  )
})

it.each(['succeeds', 'fails'])(
  'shows a pending part read in both Areas and pauses Next until it %s',
  async (outcome) => {
    const files = ['pin.kcl', 'spacer.kcl']
    const { panes, pane } = await linkedAreas(files, ['pin.kcl'])
    const response = Promise.withResolvers<Response>()
    const request = vi.fn<typeof fetch>(() => response.promise)
    vi.stubGlobal('fetch', request)
    render(panes())
    const left = pane('Left')
    const right = pane('Right')
    fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('spacer.kcl', left)

    for (const pane of [left, right]) {
      expect(await pane.findByText('Analyzing…')).toBeVisible()
      const next = pane.getByRole('button', { name: 'Next: Shipping' })
      expect(next).toBeDisabled()
      fireEvent.click(next)
      expect(pane.queryByLabelText('Recipient')).toBeNull()
    }
    expect(
      right.getByRole('combobox', { name: 'Project Files' })
    ).toBeDisabled()
    await chooseModel('spacer.kcl', right)
    expect(request).toHaveBeenCalledOnce()

    await act(async () => {
      if (outcome === 'succeeds') response.resolve(assemblyResponse(files))
      else response.reject(new Error('Offline'))
    })
    for (const pane of [left, right]) {
      expect(pane.queryByText('Analyzing…')).toBeNull()
      expect(pane.getByRole('button', { name: 'Next: Shipping' })).toBeEnabled()
    }
    if (outcome === 'fails') {
      expect(await left.findByRole('alert')).toHaveTextContent(
        'Could not read the part.'
      )
      expect(
        right.getByRole('combobox', { name: 'Project Files' })
      ).toHaveValue('')
      return
    }
    for (const pane of [left, right]) {
      expect(pane.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
        'spacer.kcl'
      )
    }
    clickButton('Next: Shipping', right)
    expect(right.getByLabelText('Material')).toHaveFocus()
    expect(right.queryByLabelText('Recipient')).toBeNull()
  }
)

it.each(['switching files', 'closing the Area'])(
  'releases an aborted part read in both Areas immediately after %s',
  async (change) => {
    const files = ['pin.kcl', 'spacer.kcl', 'plate.kcl']
    const { panes, pane } = await linkedAreas(files, ['pin.kcl'])
    const canceledRead = Promise.withResolvers<Response>()
    const activeRead = Promise.withResolvers<Response>()
    const request = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(canceledRead.promise)
      .mockReturnValueOnce(activeRead.promise)
    vi.stubGlobal('fetch', request)

    const view = render(panes())
    const left = pane('Left')
    const right = pane('Right')
    fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
    await chooseModel('spacer.kcl', left)
    expect(await right.findByText('Analyzing…')).toBeVisible()
    view.rerender(panes(change === 'switching files' ? 'spacer.kcl' : null))

    expect(right.queryByText('Analyzing…')).toBeNull()
    expect(right.getByRole('button', { name: 'Next: Shipping' })).toBeEnabled()
    expect(right.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
      ''
    )
    await chooseModel('plate.kcl', right)
    expect(await right.findByText('Analyzing…')).toBeVisible()
    await act(async () => {
      canceledRead.resolve(assemblyResponse(files))
      await canceledRead.promise
    })
    expect(right.getByText('Analyzing…')).toBeVisible()
    expect(right.getByRole('button', { name: 'Next: Shipping' })).toBeDisabled()
    expect(right.queryByLabelText('Quantity')).toBeNull()

    await act(async () => {
      activeRead.resolve(assemblyResponse(files))
      await activeRead.promise
    })
    expect(right.queryByText('Analyzing…')).toBeNull()
    expect(right.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
      'plate.kcl'
    )
    expect(await right.findByLabelText('Quantity')).toHaveValue(1)
    expect(request).toHaveBeenCalledTimes(2)
  }
)

async function newJobFromLocalProject(draft: FactoryDraft) {
  const projects = testProjects()
  const request = vi.fn(async () => Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  registry = new Registry()
  await registry.configure([
    workspaces,
    manufacture,
    provide(projectSessionService, projects),
    provide(routerService, createRouterRegistryService()),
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
      scope: 'file',
      file: { project: { kind: 'local', path: root }, path: 'main.kcl' },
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

function mockCloudQuote(project: () => Response) {
  const projectPath = '/user/projects/' + cloudProjectId
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === projectPath) return project()
    if (path === '/user/addresses' && init?.method === 'POST')
      return Response.json(
        { id: 'card', revision_id: 'saved-address' },
        { status: 201 }
      )
    if (path === '/user/factory/jobs' && init?.method === 'POST')
      return Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  return { request, projectPath }
}

it('retries only the failed part with a fresh read and keeps the other parts', async () => {
  const files = ['pin.kcl', 'bracket.kcl']
  const { panes, pane } = await linkedAreas(files, ['pin.kcl'])
  let revision = 'first-save'
  const { request } = mockCloudQuote(() => assemblyResponse(files, revision))
  const retry = Promise.withResolvers<Map<string, never[]>>()
  checkBodies
    .mockResolvedValueOnce(new EngineUnavailableError(cloudPart('bracket.kcl')))
    .mockReturnValueOnce(retry.promise)
  render(panes())
  const left = pane('Left')
  const right = pane('Right')
  fireEvent.click(await left.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('bracket.kcl', left)
  const alert = await left.findByRole('alert')
  expect(alert).toHaveTextContent(/modeling engine is temporarily unavailable/i)
  expect(left.queryByText('Invalid model')).toBeNull()
  expect(left.getByText('Incomplete')).toBeVisible()
  expect(alert).toHaveTextContent('bracket.kcl')
  expect(
    left.getByRole('combobox', { name: 'Project Files' })
  ).not.toBeInvalid()
  expect(right.getByRole('button', { name: 'Retry' })).toBeEnabled()
  expect(checkBodies).toHaveBeenCalledOnce()

  revision = 'next-save'
  clickButton('Retry', left)
  await waitFor(() => expect(checkBodies).toHaveBeenCalledTimes(2))
  expect(left.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(right.getByRole('button', { name: 'Next: Shipping' })).toBeDisabled()
  expect(
    checkBodies.mock.calls.map(([, , parts]) =>
      parts.map(({ entry, project }) => [entry, project.version])
    )
  ).toEqual([[['bracket.kcl', 'first-save']], [['bracket.kcl', 'next-save']]])
  await act(async () => retry.resolve(new Map()))
  expect(await left.findByLabelText('Material')).toBeEnabled()
  expect(left.queryByRole('alert')).toBeNull()
  expect(right.getByRole('combobox', { name: 'Project Files' })).toHaveValue(
    'bracket.kcl'
  )
  expect(
    left.getByRole('button', { name: 'Edit pin.kcl' }).closest('li')
  ).toHaveTextContent('Qty 3')
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
})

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
  const forProject = vi.fn(() => ({ visible: visible.value, reveal, ask }))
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
  registry.required(routerService).setNavigate(navigate)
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
      scope: 'file',
      file: { project: { kind: 'cloud', id: cloudProjectId }, path: 'pin.kcl' },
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

it('uses the latest saved cloud version at confirmation for every selected model and PDF', async () => {
  const projects = testProjects()
  let saving = true
  const account = await projectQuote(projects, () =>
    saving ? undefined : 'second-pick-save'
  )
  const drawing = 'detail:rev2.pdf'
  const files = ['pin.kcl', 'bracket.kcl', drawing]
  let revision = 'first-pick-save'
  const { request, projectPath } = mockCloudQuote(() =>
    assemblyResponse(files, revision)
  )
  const onBack = vi.fn()
  const form = openAssembly(projects, { files })('pin.kcl')
  render(<JobFormView {...form.props} onBack={onBack} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('pin.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fillField('Quantity', '7')
  fillField('Notes (optional)', 'Deburr edges')
  fireEvent.click(chooseSupportingPdf(drawing))
  clickButton('Done')
  await screen.findByRole('button', { name: 'Edit pin.kcl' })

  revision = 'second-pick-save'
  clickButton('Add a Part')
  await chooseModel('bracket.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  clickButton('Done')
  await screen.findByRole('button', { name: 'Edit bracket.kcl' })
  expect(request).toHaveBeenCalledTimes(2)
  expect(
    checkBodies.mock.calls.map(([, , parts]) =>
      parts.map(({ entry, project }) => [entry, project.version])
    )
  ).toEqual([
    [['pin.kcl', 'first-pick-save']],
    [['bracket.kcl', 'second-pick-save']],
  ])
  request.mockClear()

  await advanceToShipping()
  fillFactoryShipping()
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(screen.getByText(drawing)).toBeVisible()
  expect(
    screen.queryByText(/saved version (first|second)-pick-save/i)
  ).toBeNull()
  expect(screen.queryByText(/27 bytes/i)).toBeNull()
  expect(request).not.toHaveBeenCalled()
  expect(checkBodies).toHaveBeenCalledTimes(2)

  clickButton('Confirm and submit')
  expect(await screen.findByRole('alert')).toHaveTextContent(/finish saving/)
  expect(request).not.toHaveBeenCalled()
  saving = false
  request.mockResolvedValueOnce(assemblyResponse(['pin.kcl', 'bracket.kcl']))
  clickButton('Confirm and submit')
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent(drawing)
  )
  expect(request).toHaveBeenCalledTimes(1)
  expect(checkBodies).toHaveBeenCalledTimes(2)
  request.mockClear()
  revision = 'confirmation-save'
  const analysis = Promise.withResolvers<Map<string, ModelFile[]>>()
  checkBodies.mockReturnValueOnce(analysis.promise)
  clickButton('Confirm and submit')
  const submitting = screen.getByRole('button', { name: 'Submitting…' })
  expect(submitting).toBeDisabled()
  expect(within(submitting).getByTestId('spinner')).toBeVisible()

  await waitFor(() => expect(checkBodies).toHaveBeenCalledTimes(3))
  const receipt = Promise.withResolvers<Response>()
  request
    .mockResolvedValueOnce(
      Response.json({ id: 'card', revision_id: 'saved-address' })
    )
    .mockReturnValueOnce(receipt.promise)
  await act(async () => analysis.resolve(new Map()))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
  expect(within(submitting).getByTestId('spinner')).toBeVisible()
  await act(async () =>
    receipt.resolve(
      Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
    )
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(screen.queryByTestId('spinner')).toBeNull()
  expect(
    request.mock.calls.map(([input, init]) => [
      new URL(String(input)).pathname,
      init?.method ?? 'GET',
    ])
  ).toEqual([
    [projectPath, 'GET'],
    ['/user/addresses', 'POST'],
    ['/user/factory/jobs', 'POST'],
  ])
  expect(checkBodies).toHaveBeenCalledTimes(3)
  expect(
    checkBodies.mock.calls[2][2].map((part) => part.project.version)
  ).toEqual([revision, revision])
  const job = request.mock.calls[2]
  const payload = job[1]?.body
  if (!(payload instanceof FormData)) throw new Error('Expected form data')
  expect([...payload.keys()]).toEqual(['body'])
  expect(await submittedParts([job])).toMatchObject({
    project_id: cloudProjectId,
    parts: [
      {
        path: 'pin.kcl',
        project_version_id: revision,
        material: 'Aluminum',
        finish: 'Anodized',
        quantity: 7,
        notes: 'Deburr edges',
        supporting_files: [{ path: drawing, project_version_id: revision }],
      },
      { path: 'bracket.kcl', project_version_id: revision, quantity: 1 },
    ],
  })
  expect(onBack).not.toHaveBeenCalled()
  clickButton('Close')
  expect(onBack).toHaveBeenCalledOnce()
  expect(account.draft.peek()).toEqual({})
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

it('sends file uploads to the portal and never starts an upload from a drop', async () => {
  const account = await projectQuote()
  const view = render(<JobFormView />)
  const portal = await screen.findByRole('link', {
    name: 'Zoo Manufacturing web portal',
  })
  expect(portal.getAttribute('href')).toMatch(/\/manufacturing\/portal$/)
  expect(screen.queryByText('Choose file')).toBeNull()
  expect(view.container.querySelector('input[type="file"]')).toBeNull()
  for (const name of ['plate.step', 'pin.STP', 'main.kcl']) {
    fireEvent.drop(portal, {
      dataTransfer: { files: [new File(['model'], name)] },
    })
    expect(partsOf(account.draft.peek())).toHaveLength(0)
  }
  expect(
    screen.queryByRole('button', { name: 'Next: Shipping' })
  ).toBeDisabled()
})

it.each(['raw KCL', 'project STEP'])(
  'refuses %s before adding it to a quote',
  async (kind) => {
    const account = await projectQuote()
    const part = cloudPart(kind === 'raw KCL' ? 'loose.kcl' : 'plate.step')
    if (kind === 'raw KCL') {
      Reflect.deleteProperty(part, 'project')
      part.files = [{ path: part.entry, data: new Blob(['raw']) }]
    }
    const id = account.addPendingPart(account.draft.peek())
    if (!id) throw new Error('Missing pending part')
    const signal = new AbortController().signal
    account.startPartRead(account.draft.peek(), id, part.entry, signal)
    account.finishPartRead(id, signal, part)
    const card = pendingPartsOf(account.draft.peek())[0]
    expect(card?.issue).toBeInstanceOf(Error)
    expect(card?.part).toBeUndefined()
    expect(account.catalog).not.toHaveBeenCalled()
  }
)

it('selects a delivery state by name or abbreviation and validates phone and ZIP', async () => {
  const account = await projectQuote()
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  await advanceToShipping()
  const state = screen.getByRole('combobox', { name: 'State' })
  expect(state).toBeInvalid()
  const phone = screen.getByLabelText('Phone')
  fireEvent.change(state, { target: { value: 'Arizona' } })
  expect(screen.getByRole('option', { name: 'Arizona (AZ)' })).toBeVisible()
  fireEvent.keyDown(state, { key: 'Tab' })
  expect(state).toBeInvalid()
  fireEvent.change(state, { target: { value: 'AR' } })
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Arkansas (AR)')
  fireEvent.click(screen.getByRole('option', { name: 'Arkansas (AR)' }))
  expect(account.draft.peek().delivery?.state).toBe('AR')
  fillFactoryShipping()
  expect(state).toBeValid()
  const zipField = screen.getByLabelText<HTMLInputElement>('ZIP')
  fillField('ZIP', '')
  expect(zipField.validity.valueMissing).toBe(true)
  expect(zipField.validity.customError).toBe(false)
  fillField('ZIP', '1234')
  expect(zipField.validationMessage).toBe(
    'Please enter a valid US ZIP code, such as 12345 or 12345-6789.'
  )
  for (const zip of ['90210', '90210-1234', '902101234']) {
    fillField('ZIP', zip)
    expect(screen.getByLabelText('ZIP')).toBeValid()
  }
  fillField('Phone', 'invalid')
  expect(phone).toBeInvalid()
  fillField('Phone', '(202) 555-0100')
  expect(phone).toBeValid()
  fillField('Phone', '+44 20 7946 0100')
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(account.draft.peek().order?.delivery?.postal.state).toBe('CA')
})

it('preserves the draft and retries body validation after a rejected confirmation', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const files = ['arm.kcl', 'detail:rev2.pdf', 'shape.kcl']
  const area = openAssembly(projects, { files })
  const { request } = mockCloudQuote(() => assemblyResponse(files))
  const arm = cloudPart('arm.kcl')
  arm.drawings = [{ path: 'detail:rev2.pdf', version: 'save' }]
  seedDraft(account, { parts: [specified(arm)] })
  const back = render(area('arm.kcl'))
  await screen.findByRole('button', { name: 'Edit arm.kcl' })
  await advanceToShipping()
  fillFactoryShipping()
  back.unmount()
  render(area('arm.kcl'))
  expect(await screen.findByLabelText('Recipient')).toHaveValue('Person')
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
  onTestFinished(() => scroll.mockRestore())
  checkBodies.mockResolvedValueOnce(new Error(foreignImportMessage))
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(checkBodies).not.toHaveBeenCalled()
  clickButton('Confirm and submit')

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(foreignImportMessage)
  expect(
    screen.queryByRole('button', { name: 'Ask Zookeeper for help' })
  ).toBeNull()
  expect(
    within(alert).getByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeVisible()
  expect(scroll.mock.contexts).toContain(alert)
  expect(request).toHaveBeenCalledTimes(1)
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )
  expect(screen.getByText('100 Sample Street')).toBeVisible()

  checkBodies.mockResolvedValueOnce(
    new EngineUnavailableError(cloudPart('arm.kcl'))
  )
  clickButton('Confirm and submit')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /modeling engine is temporarily unavailable/i
  )
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )

  checkBodies.mockResolvedValueOnce(
    new Map([['arm.kcl', [{ path: 'shape.kcl', size: 51 }]]])
  )
  clickButton('Confirm and submit')
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(checkBodies).toHaveBeenCalledTimes(3)
  clickButton('Submit another job')
  const add = await screen.findByRole('button', { name: 'Add a Part' })
  expect(screen.getByRole('button', { name: 'Next: Shipping' })).toBeDisabled()
  expect(account.draft.peek()).toEqual({})
  fireEvent.click(add)
  expect(
    await screen.findByRole('combobox', { name: 'Project Files' })
  ).toHaveValue('')
  expect(screen.getByRole('option', { name: 'arm.kcl' })).toBeEnabled()
  expect(pendingPartsOf(account.draft.peek())).toHaveLength(1)
  expect(
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  ).toHaveLength(2)
})

it('lets a new job replace an outdated drawing with the current saved PDF', async () => {
  const account = await projectQuote()
  const part = cloudPart('arm.kcl')
  part.drawings = [{ path: 'detail:rev2.pdf', version: 'older', pending: true }]
  seedDraft(account, { parts: [specified(part)] })
  render(<JobFormView />)
  const next = await screen.findByRole('button', { name: 'Next: Shipping' })
  fireEvent.click(next)
  expect(screen.queryByLabelText('Recipient')).toBeNull()
  expect(partsOf(account.draft.peek())[0].drawings).toEqual(part.drawings)
  clickButton('Edit arm.kcl')
  expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  const pdf = chooseSupportingPdf('detail:rev2.pdf')
  expect(pdf).not.toBeChecked()
  fireEvent.click(pdf)
  clickButton('Update Part')
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([
    { path: 'detail:rev2.pdf' },
  ])
  expect(await advanceToShipping()).toBeVisible()
})

const cloudProjectId = '75869391-7e44-41a5-9064-16cfb0d6147a'

async function prepareProjectSubmission({
  multiple = false,
  local = false,
  pendingDrawing = false,
  savedAfterReview = {},
  browseElsewhere = false,
}: {
  multiple?: boolean
  local?: boolean
  pendingDrawing?: boolean
  savedAfterReview?: Record<string, string>
  browseElsewhere?: boolean
} = {}) {
  registry = new Registry()
  const org = { id: 'workshop', name: 'Prototype Workshop' }
  const account = createFactoryAccount('test', true, org.name, org.id)
  const root = '/Assembly'
  const id = cloudProjectId
  const revision = 'reviewed-save'
  const copyRevision = 'copied-save'
  const entries = ['plate.kcl', 'pin.kcl']
  const drawing = 'plate.pdf'
  const library = { id: 'shared', name: 'Shared Projects', org_id: org.id }
  const libraries = [
    library,
    { id: 'own', name: 'Personal', org_id: undefined },
    { id: 'other', name: 'Another org', org_id: 'other' },
    { id: 'portal', name: 'Portal', org_id: org.id, source: 'factory_portal' },
  ]
  if (multiple) libraries.push({ id: 'tools', name: 'Tooling', org_id: org.id })
  const access: ProjectAccessResponse = {
    scope: 'personal',
    can_edit: true,
    can_delete: true,
    can_manage_organization: true,
  }
  const personal = {
    id,
    title: 'Assembly',
    revision,
    metadata_revision: 'personal-metadata',
    library_id: undefined as string | undefined,
    access,
    files: [...entries, drawing, 'unselected.kcl'].map((relative_path) => ({
      id: relative_path,
      relative_path,
      byte_size: 24,
      file_role: 'project_file',
    })),
  }
  const moved = {
    ...personal,
    metadata_revision: 'moved-metadata',
    access: {
      ...personal.access,
      scope: 'organization',
      organization_id: org.id,
    } satisfies ProjectAccessResponse,
  }
  let project = personal
  const transferProjectToOrganization = vi.fn(async () => {
    project = moved
    return moved
  })
  const changeProjectLibrary = vi.fn(
    async (
      _id: string,
      libraryId: string | undefined,
      _revision: string
    ): Promise<undefined> => {
      project = {
        ...project,
        library_id: libraryId,
        metadata_revision: 'assigned',
      }
    }
  )
  const router = createRouterRegistryService()
  const navigate = vi.fn()
  router.setNavigate(navigate)
  const projects = testProjects()
  const opening = projects.openProject({
    contents: { name: 'Assembly', path: root, children: [] },
    metadata: { title: 'Assembly', readWriteAccess: true },
    storage: local ? undefined : { type: 'cloud', projectId: id },
  })
  const saving = createEditorSave(() => [])
  const store = createWorkspaceTabs()
  const tabs = {
    ...store,
    ...createTabActions(
      store,
      () => router,
      () => registry.optional(editorsService),
      () => saving.service
    ),
  }
  tabs.visitProject(
    {
      scope: 'project',
      project: local ? { kind: 'local', path: root } : { kind: 'cloud', id },
    },
    opening,
    projects.retain,
    'manufacture'
  )
  const workspace = {
    id: 'manufacture',
    label: 'Manufacture',
    defaultScope: 'project' as const,
    defaultVersion: 1,
    layout: area('files', 'project'),
  }
  onTestFinished(
    tabs.connectSelection(() => ({
      workspace,
      arrangement: createArrangement(workspace),
      tabId: tabs.activeId.peek()!,
      options: [workspace],
      select: vi.fn(),
    }))
  )
  onTestFinished(() => {
    tabs.dispose()
    projects.closeProject()
    saving.dispose()
  })
  await registry.configure([
    editors,
    provide(editorSaveService, saving.service),
    contribute(editorCapabilityFacet, () => ({
      id: 'test-save',
      matches: '*' as const,
      setup: saving.setup,
    })),
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, router),
    provide(workspaceTabsService, tabs),
    provide(projectSessionService, projects),
    provide(cloudStorageService, {
      ...testCloud(),
      pathFor: (projectId: string) => '/cloud/' + projectId,
      savedRevision: () => project.revision,
      transferProjectToOrganization,
      changeProjectLibrary,
      listProjects: vi.fn(async () => [project]),
    }),
  ])
  const createJob = vi.fn(async () =>
    Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
  )
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/user/org') return Response.json(org)
      if (path === '/user/project-libraries')
        return Response.json({ items: libraries })
      if (path === '/user/projects/' + id) return Response.json(project)
      if (local && path === '/user/projects/copy')
        return Response.json({
          ...moved,
          id: 'copy',
          revision: copyRevision,
          library_id: 'shared',
        })
      if (path.endsWith('/materials'))
        return Response.json({ items: [{ name: 'Aluminum' }] })
      if (path.endsWith('/finishes'))
        return Response.json({ items: [{ name: 'Anodized' }] })
      if (path === '/org/addresses' && init?.method === 'POST')
        return Response.json(
          { id: 'card', revision_id: 'address-revision' },
          { status: 201 }
        )
      if (path === '/org/addresses') return Response.json({ items: [] })
      if (path === '/user/factory/jobs' && init?.method === 'POST')
        return createJob()
      return new Response(null, { status: 404 })
    })
  vi.stubGlobal('fetch', request)
  const client = account.clientFor(account.lifetime)
  collectFiles.mockReset()
  uploadProject.mockReset()
  if (local) {
    collectFiles.mockResolvedValue(
      personal.files.map(({ relative_path }) => ({
        relativePath: relative_path,
        data: new TextEncoder().encode(relative_path),
      }))
    )
    uploadProject.mockResolvedValue({
      ...moved,
      id: 'copy',
      revision: copyRevision,
      library_id: 'shared',
    })
  }
  const parts = await Promise.all(
    entries.map(async (entry): Promise<Part> => {
      if (local)
        return {
          source: personal.title,
          entry,
          files: [{ path: entry, data: new Blob([entry]) }],
          project: { root, pdfs: [drawing] },
          drawings: entry === 'plate.kcl' ? [{ path: drawing }] : undefined,
        }
      const part = await savedPart(
        client,
        account.orgId,
        id,
        root,
        entry,
        false
      )
      if (part instanceof Error) throw part
      if (entry === 'plate.kcl')
        part.drawings = [
          {
            path: drawing,
            version: revision,
            ...(pendingDrawing && { pending: true }),
          },
        ]
      return part
    })
  )
  if (browseElsewhere) {
    projects.openProject({
      contents: { name: 'Other', path: '/Other', children: [] },
      metadata: { title: 'Other', readWriteAccess: true },
    })
    tabs.visitHome('/home?workspace=manufacture', 'home')
  }
  seedDraft(account, {
    opening: browseElsewhere ? opening : undefined,
    parts: parts.map((part) => specified(part)),
  })
  render(
    <MemoryRouter>
      <JobFormView />
    </MemoryRouter>
  )
  await screen.findByRole('button', { name: 'Next: Shipping' })
  if (pendingDrawing) {
    clickButton('Next: Shipping')
    expect(screen.queryByLabelText('Recipient')).toBeNull()
    clickButton('Edit plate.kcl')
    const pdf = chooseSupportingPdf(drawing)
    if (!pdf.checked) fireEvent.click(pdf)
    clickButton('Update Part')
    expect(partsOf(account.draft.peek())[0].drawings).toEqual([
      { path: drawing },
    ])
  }
  await advanceToShipping()
  fillFactoryShipping()
  expect(screen.queryByText(/to keep your project personal/i)).toBeNull()
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByText(/to keep your project personal/i)).toBeNull()
  const draft = account.draft.peek()
  onTestFinished(() => account.dispose())

  const dialogName = local
    ? 'Save to Zoo Cloud to request a quote'
    : 'Move project to request a quote'
  const actionName = local ? 'Save and submit' : 'Move and submit'
  const writes = () =>
    request.mock.calls.filter(([, init]) => init?.method === 'POST')
  const jobs = () =>
    writes().filter(([input]) =>
      new URL(String(input)).pathname.endsWith('/factory/jobs')
    )
  const openDialog = () => {
    clickButton('Confirm and submit')
    return screen.findByRole('dialog', { name: dialogName })
  }
  async function approve() {
    const dialog =
      screen.queryByRole('dialog', { name: dialogName }) ?? (await openDialog())
    const button = within(dialog).getByRole('button', { name: actionName })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
  }
  const expectUnsubmitted = () => {
    expect(transferProjectToOrganization).not.toHaveBeenCalled()
    expect(changeProjectLibrary).not.toHaveBeenCalled()
    expect(uploadProject).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  }
  expectUnsubmitted()
  if (local) {
    expect(checkBodies).not.toHaveBeenCalled()
    expect(collectFiles).not.toHaveBeenCalled()
    if (Object.keys(savedAfterReview).length)
      collectFiles.mockResolvedValue(
        Object.entries({
          ...Object.fromEntries(
            personal.files.map(({ relative_path }) => [
              relative_path,
              relative_path,
            ])
          ),
          ...savedAfterReview,
        }).map(([relativePath, contents]) => ({
          relativePath,
          data: new TextEncoder().encode(contents),
        }))
      )
  }
  const openingDialog = openDialog()
  expect(
    screen.getByRole('button', { name: 'Preparing request…' })
  ).toBeDisabled()
  const dialog = await openingDialog
  expect(dialog).toHaveTextContent('Project: Assembly')
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(account.draft.peek()).toBe(draft)
  expectUnsubmitted()
  return {
    account,
    approve,
    createJob,
    dialog,
    draft,
    navigate,
    tabs,
    writes,
    jobs,
    transferProjectToOrganization,
    changeProjectLibrary,
    library,
    closeProject: projects.closeProject,
    org,
    personal,
    moved,
    copyRevision,
  }
}

async function submittedParts(
  jobs: ReadonlyArray<readonly [unknown, RequestInit?]>
): Promise<unknown> {
  expect(jobs).toHaveLength(1)
  const data = jobs[0][1]?.body
  if (!(data instanceof FormData))
    throw new Error('Expected a manufacturing job payload')
  const body = data.get('body')
  if (!(body instanceof Blob))
    throw new Error('Expected manufacturing job details')
  return JSON.parse(await body.text())
}

it('validates and copies the files saved when a local quote is confirmed', async () => {
  const savedAfterReview = {
    'plate.kcl': 'import "shape.kcl" as shape',
    'shape.kcl': 'edge = 9',
    'plate.pdf': 'updated drawing',
  }
  const updatedFiles = Object.entries(savedAfterReview).map(
    ([relativePath, contents]) => ({
      relativePath,
      data: new TextEncoder().encode(contents),
    })
  )
  const {
    account,
    approve,
    createJob,
    dialog,
    draft,
    copyRevision,
    tabs,
    navigate,
    writes,
    jobs,
  } = await prepareProjectSubmission({ local: true, savedAfterReview })
  expect(checkBodies).toHaveBeenCalledTimes(1)
  const [, , parts, , archive] = checkBodies.mock.calls[0]
  expect(await parts[0].files[0].data.text()).toBe(
    savedAfterReview['plate.kcl']
  )
  expect(archive).toEqual(expect.arrayContaining(updatedFiles))
  expect(uploadProject).not.toHaveBeenCalled()
  expect(dialog).toHaveTextContent(
    /saved version in a cloud library owned by Prototype Workshop/
  )
  expect(dialog).toHaveTextContent(/All 5 project files will be copied/)
  expect(dialog).toHaveTextContent(/local files will stay on this computer/i)
  expect(dialog).toHaveTextContent(
    /edit the cloud project and submit a revision/i
  )
  expect(dialog).toHaveTextContent(/requesting a quote, not placing an order/)
  expect(
    within(dialog).getByRole('combobox', { name: 'Organization library' })
  ).toHaveDisplayValue('Shared Projects')
  clickButton('Close', within(dialog))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(
    screen.getByRole('button', { name: 'Confirm and submit' })
  ).toBeVisible()
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.getByText('100 Sample Street')).toBeVisible()
  expect(account.draft.peek()).toBe(draft)
  expect(uploadProject).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
  const response = Promise.withResolvers<Response>()
  createJob.mockImplementationOnce(() => response.promise)
  await approve()
  await waitFor(() => expect(jobs()).toHaveLength(1))
  expect(navigate).not.toHaveBeenCalled()
  response.resolve(
    Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      '/project/copy?workspace=manufacture&scope=project',
      { state: { workspaceTabId: tabs.activeId.peek(), replaceProject: true } }
    )
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(2)
  expect(uploadProject).toHaveBeenCalledTimes(1)
  expect(uploadProject.mock.calls[0][2]).toEqual(
    expect.arrayContaining([
      ...updatedFiles,
      expect.objectContaining({ relativePath: 'pin.kcl' }),
      expect.objectContaining({ relativePath: 'unselected.kcl' }),
    ])
  )
  expect(uploadProject.mock.calls[0][3]).toEqual({ libraryId: 'shared' })
  expect(await submittedParts(jobs())).toMatchObject({
    project_id: 'copy',
    parts: [
      {
        path: 'plate.kcl',
        project_version_id: copyRevision,
        supporting_files: [
          { path: 'plate.pdf', project_version_id: copyRevision },
        ],
      },
      { path: 'pin.kcl', project_version_id: copyRevision },
    ],
  })
})

it('requires checking Zoo Cloud after a lost copy acknowledgement', async () => {
  const { approve, account, jobs } = await prepareProjectSubmission({
    local: true,
  })
  uploadProject.mockRejectedValueOnce(new Error('Response lost'))
  await approve()
  expect(await screen.findByText('Check your Zoo Cloud library')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'I found the copy. Discard submission' })
  ).toBeVisible()
  clickButton('I checked and no copy appeared')
  expect(account.draft.peek().parts).toHaveLength(2)
  expect(uploadProject).toHaveBeenCalledTimes(1)
  expect(jobs()).toHaveLength(0)
})

it('keeps edits in the local tab when the model changes while the job is being submitted', async () => {
  const { approve, createJob, jobs, navigate } = await prepareProjectSubmission(
    { local: true }
  )
  const editor = requireSuccess(
    registry
      .required(editorsService)
      .openEditor('/Assembly/plate.kcl', 'original')
  )
  const response = Promise.withResolvers<Response>()
  createJob.mockImplementationOnce(() => response.promise)
  await approve()
  await waitFor(() => expect(jobs()).toHaveLength(1))
  editor.dispatch({ changes: { from: 0, to: 8, insert: 'edited' } })
  response.resolve(
    Response.json({ id: 'job-5', status: 'new' }, { status: 201 })
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(editor.contents.peek()).toBe('edited')
  expect(navigate).not.toHaveBeenCalled()
  expect(uploadProject).toHaveBeenCalledTimes(1)
})

it('requires a decision on a retained drawing before moving a project', async () => {
  const { approve, transferProjectToOrganization, writes } =
    await prepareProjectSubmission({ pendingDrawing: true })
  expect(transferProjectToOrganization).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
})

it('requires fresh consent if a saved file changes before saving a local project', async () => {
  const { approve, dialog, personal, writes } = await prepareProjectSubmission({
    local: true,
  })
  collectFiles.mockResolvedValueOnce(
    personal.files.map(({ relative_path }) => ({
      relativePath: relative_path,
      data: new TextEncoder().encode(
        relative_path === 'unselected.kcl' ? 'changed' : relative_path
      ),
    }))
  )
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Saved files changed'
  )
  expect(uploadProject).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)
})

it('explains the ownership change and lets the user cancel before moving the project and requesting one quote', async () => {
  const {
    account,
    approve,
    dialog,
    draft,
    jobs,
    writes,
    transferProjectToOrganization,
    changeProjectLibrary,
    personal: { id, revision },
  } = await prepareProjectSubmission()
  expect(dialog).toHaveTextContent(
    /saved version in a cloud library owned by Prototype Workshop/
  )
  expect(dialog).toHaveTextContent(
    /Prototype Workshop will own the entire project, including all 4 files and all saved versions/
  )
  expect(dialog).toHaveTextContent(/No copy will remain in Personal Cloud/)
  expect(
    within(dialog).getByText(/to keep your project personal/i)
  ).toBeVisible()
  expect(
    within(dialog).getByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeVisible()
  expect(dialog).toHaveTextContent(
    /linked to a manufacturing job.*move it back/
  )
  expect(dialog).toHaveTextContent(/requesting a quote, not placing an order/)
  expect(
    within(dialog).getByRole('combobox', { name: 'Organization library' })
  ).toHaveDisplayValue('Shared Projects')
  clickButton('Cancel', within(dialog))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(
    screen.getByRole('button', { name: 'Confirm and submit' })
  ).toBeVisible()
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    /3\s*Review/
  )
  expect(screen.getByText('100 Sample Street')).toBeVisible()
  expect(account.draft.peek()).toBe(draft)
  expect(transferProjectToOrganization).not.toHaveBeenCalled()
  expect(changeProjectLibrary).not.toHaveBeenCalled()
  expect(writes()).toHaveLength(0)

  clickButton('Edit shipping details')
  expect(screen.getByLabelText('Recipient')).toHaveValue('Person')
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(writes()).toHaveLength(0)

  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(transferProjectToOrganization).toHaveBeenCalledExactlyOnceWith(id)
  expect(changeProjectLibrary).toHaveBeenCalledExactlyOnceWith(
    id,
    'shared',
    'moved-metadata'
  )
  expect(account.history.value[0]).toMatchObject({
    projectId: id,
    partCount: 2,
    submittedFile: undefined,
  })
  expect(writes()).toHaveLength(2)
  expect(await submittedParts(jobs())).toMatchObject({
    project_id: id,
    parts: [
      {
        path: 'plate.kcl',
        project_version_id: revision,
        supporting_files: [{ path: 'plate.pdf', project_version_id: revision }],
      },
      { path: 'pin.kcl', project_version_id: revision },
    ],
  })
})

it('requires an organization library choice and retries a failed assignment without moving ownership twice', async () => {
  const {
    approve,
    dialog,
    jobs,
    writes,
    transferProjectToOrganization,
    changeProjectLibrary,
  } = await prepareProjectSubmission({ multiple: true })
  const picker = within(dialog).getByRole('combobox', {
    name: 'Organization library',
  })
  const submit = within(dialog).getByRole('button', { name: 'Move and submit' })
  expect(picker).toHaveValue('')
  expect(submit).toBeDisabled()
  const options = within(picker).getAllByRole<HTMLOptionElement>('option')
  expect(
    options.filter((option) => option.value).map((option) => option.text)
  ).toEqual(['Shared Projects', 'Tooling'])
  fireEvent.change(picker, { target: { value: 'tools' } })
  expect(submit).toBeEnabled()

  changeProjectLibrary.mockRejectedValueOnce(new Error('Assignment failed'))
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Your organization owns the project'
  )
  expect(writes()).toHaveLength(0)
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
  expect(changeProjectLibrary).toHaveBeenLastCalledWith(
    cloudProjectId,
    'tools',
    'moved-metadata'
  )
  expect(jobs()).toHaveLength(1)
})

it('keeps submission locked if the server does not confirm the chosen library', async () => {
  const { approve, dialog, writes, changeProjectLibrary } =
    await prepareProjectSubmission()
  changeProjectLibrary.mockResolvedValueOnce(undefined)
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'destination library'
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(0)

  clickButton('Cancel', within(dialog))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  clickButton('Confirm and submit')
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(writes()).toHaveLength(0)
})

it.each(['organization', 'saved version', 'permission', 'session', 'library'])(
  'does not move the project when the %s changes while the dialog is open',
  async (changed) => {
    const {
      approve,
      dialog,
      writes,
      org,
      personal,
      closeProject,
      library,
      transferProjectToOrganization,
    } = await prepareProjectSubmission()
    if (changed === 'organization') org.id = 'another-org'
    if (changed === 'saved version') personal.revision = 'later-save'
    if (changed === 'permission')
      personal.access.can_manage_organization = false
    if (changed === 'library') library.org_id = 'other'
    if (changed === 'session') closeProject()
    await approve()
    expect(await within(dialog).findByRole('alert')).toBeVisible()
    expect(transferProjectToOrganization).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
    expect(
      screen.queryByRole('button', { name: 'Confirm and submit' })
    ).toBeNull()
  }
)

it('keeps a blocked transfer out of checkout and rechecks ownership on retry', async () => {
  const { approve, dialog, writes, moved, transferProjectToOrganization } =
    await prepareProjectSubmission()
  transferProjectToOrganization
    .mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { status: 409 })
    )
    .mockResolvedValueOnce({
      ...moved,
      access: { ...moved.access, organization_id: 'wrong-org' },
    })
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'existing Zoo Manufacturing jobs'
  )
  expect(writes()).toHaveLength(0)
  await approve()
  await waitFor(() =>
    expect(within(dialog).getByRole('alert')).toHaveTextContent('project owner')
  )
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(0)
})

it('does not submit after closing the project during a move', async () => {
  const {
    approve,
    dialog,
    writes,
    closeProject,
    moved,
    transferProjectToOrganization,
    changeProjectLibrary,
  } = await prepareProjectSubmission()
  const started = Promise.withResolvers<undefined>()
  const completed = Promise.withResolvers<typeof moved>()
  transferProjectToOrganization.mockImplementationOnce(() => {
    started.resolve(undefined)
    return completed.promise
  })
  await approve()
  await started.promise
  expect(
    within(dialog).getByRole('button', { name: /move.*submit/i })
  ).toBeDisabled()
  closeProject()
  completed.resolve(moved)
  expect(await within(dialog).findByRole('alert')).toBeVisible()
  expect(changeProjectLibrary).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: 'Confirm and submit' })
  ).toBeNull()
  expect(writes()).toHaveLength(0)
})

it('rechecks ownership after a lost acknowledgement without moving or submitting twice', async () => {
  const {
    approve,
    dialog,
    jobs,
    writes,
    personal,
    moved,
    transferProjectToOrganization,
  } = await prepareProjectSubmission()
  transferProjectToOrganization.mockImplementationOnce(async () => {
    Object.assign(personal, moved)
    throw new Error('Response lost')
  })
  await approve()
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Could not confirm'
  )
  expect(writes()).toHaveLength(0)
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
  expect(jobs()).toHaveLength(1)
})

it('lets a user edit a rejected request after a move without losing the PDF or repeating the move', async () => {
  const { approve, createJob, jobs, transferProjectToOrganization } =
    await prepareProjectSubmission()
  createJob.mockResolvedValueOnce(
    Response.json({ message: 'Choose another quantity' }, { status: 400 })
  )
  await approve()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Choose another quantity'
  )
  clickButton('Edit part details')
  clickButton('Edit plate.kcl')
  fillField('Quantity', '2')
  clickButton('Update Part')
  clickButton('Return to Review')
  expect(verify).toHaveBeenCalledOnce()
  fireEvent.click(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  )
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(jobs()).toHaveLength(2)
  expect(transferProjectToOrganization).toHaveBeenCalledTimes(1)
  expect(await submittedParts(jobs().slice(1))).toMatchObject({
    parts: [
      {
        path: 'plate.kcl',
        quantity: 2,
        supporting_files: [
          { path: 'plate.pdf', project_version_id: 'reviewed-save' },
        ],
      },
      { path: 'pin.kcl' },
    ],
  })
})

it('resumes an acknowledged cloud copy in a fresh Area after the local source closes', async () => {
  const { account, approve, createJob, jobs, closeProject, navigate } =
    await prepareProjectSubmission({ local: true })
  createJob.mockResolvedValueOnce(
    Response.json({ message: 'Review quantity' }, { status: 422 })
  )
  await approve()
  await screen.findByRole('alert')
  cleanup()
  closeProject()
  render(
    <MemoryRouter>
      <JobFormView />
    </MemoryRouter>
  )
  clickButton('Confirm and submit')
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(jobs()).toHaveLength(2)
  expect(uploadProject).toHaveBeenCalledOnce()
  expect(account.draft.peek().receipt?.id).toBe('job-5')
  expect(navigate).not.toHaveBeenCalled()
})

it('prepares, saves and retries a quote with no mounted Manufacturing Areas', async () => {
  const { account, draft, createJob, jobs, writes, copyRevision } =
    await prepareProjectSubmission({ local: true, browseElsewhere: true })
  cleanup()
  const app = { registry } as App
  checkBodies.mockClear()
  const submission = account.submission(app, draft)
  const quote = await submission.confirm()
  if (!quote || quote instanceof Error || !('choice' in quote))
    throw new Error('Expected consent for local copy')
  createJob.mockResolvedValueOnce(
    Response.json({ message: 'Retry quote' }, { status: 422 })
  )
  expect(await submission.approve(quote, 'shared')).toBeInstanceOf(Error)
  const rejected = account.draft.peek()
  expect(rejected.opening).toBeUndefined()
  expect(rejected.order?.parts[0].project.id).toBe('copy')
  expect(rejected.order?.delivery?.revision_id).toBe('address-revision')
  const resumed = render(<JobFormView />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Retry quote')
  resumed.unmount()
  await submission.approve(quote, 'shared')
  expect(jobs()).toHaveLength(1)
  await account.submission(app, rejected).confirm()
  expect(checkBodies).toHaveBeenCalledTimes(2)
  expect(account.draft.peek().receipt?.id).toBe('job-5')
  expect(jobs()).toHaveLength(2)
  expect(await submittedParts(jobs().slice(1))).toMatchObject({
    project_id: 'copy',
    parts: [
      { project_version_id: copyRevision },
      { project_version_id: copyRevision },
    ],
  })
  expect(writes()).toHaveLength(3)
  expect(uploadProject).toHaveBeenCalledOnce()
})

it.each(['copy', 'move'])(
  'can retry a rejected quote after a successful %s without repeating it',
  async (operation) => {
    const local = operation === 'copy'
    const {
      approve,
      changeProjectLibrary,
      createJob,
      jobs,
      navigate,
      transferProjectToOrganization,
      writes,
    } = await prepareProjectSubmission({ local })
    createJob.mockResolvedValueOnce(
      Response.json({ message: 'Choose another material' }, { status: 400 })
    )
    await approve()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose another material'
    )
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(jobs()).toHaveLength(1)
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm and submit' })
    )
    expect(await screen.findByText('Quote requested')).toBeVisible()
    expect(jobs()).toHaveLength(2)
    expect(writes()).toHaveLength(3)
    expect(navigate).toHaveBeenCalledTimes(local ? 1 : 0)
    expect(uploadProject).toHaveBeenCalledTimes(local ? 1 : 0)
    expect(transferProjectToOrganization).toHaveBeenCalledTimes(local ? 0 : 1)
    expect(changeProjectLibrary).toHaveBeenCalledTimes(local ? 0 : 1)
  }
)

it('opens Manufacture for the current KCL file from the status bar and hides the shortcut once there', async () => {
  registry = new Registry()
  await registry.configure([workspaces, manufacture])
  expect(registry.get(modelingStatusItemsFacet)).toContainEqual(
    expect.objectContaining({
      id: 'factory.request',
      side: 'end',
      Component: expect.anything(),
    })
  )
  const options = registry
    .get(workspaceDefinitionsFacet)
    .map((item) => item.workspace)
  const select = vi.fn()
  const tabs = registry.required(workspaceTabsService)
  const active = signal('modeling')
  tabs.visitHome('/home', 'home:example', 'start')
  onTestFinished(
    tabs.connectSelection(() => {
      const workspace = options.find((item) => item.id === active.value)!
      return {
        tabId: 'home:example',
        workspace,
        options,
        select,
        arrangement: createArrangement(workspace),
      }
    })
  )
  render(<FactoryShortcut />)
  const shortcut = screen.getByRole('button', {
    name: 'Open Manufacture workspace',
  })
  expect(shortcut).toHaveTextContent('Manufacture')
  fireEvent.click(shortcut)
  expect(select).toHaveBeenCalledWith('manufacture')
  act(() => {
    active.value = 'manufacture'
  })
  expect(screen.queryByRole('button')).toBeNull()
})

const jobId = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'
const job = {
  id: jobId,
  created_at: '2026-03-10T12:00:00Z',
  updated_at: '2026-03-12T12:00:00Z',
  status: 'in_production',
}

function manufacturingList() {
  const router = registry.required(routerService)
  router.setLocation({
    ...router.location.peek(),
    search: '?workspace=manufacture',
  })
  return <ManufacturingJobs />
}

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
                          summary.current_version_id === 'job-save'
                            ? 'model-2'
                            : 'coworker-model',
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
                        project_version_id: 'model-1',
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
    expect(await screen.findByText('Job revised')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled()
    clickButton('Submit another job')
    await waitFor(() => expect(account.draft.peek()).toEqual({}))
    expect(screen.queryByText('Job revised')).toBeNull()
    expect(navigate).not.toHaveBeenCalled()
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

it('pages through org jobs, keeps the list on refresh failure and loads only the selected job', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', true, 'Workshop')
  await registry.configure([
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, createRouterRegistryService()),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ items: [job], next_page: 'next-token' })
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [job, { ...job, id: 'archived-id', status: 'archived' }],
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        job,
        current_version: {
          file_names: ['bracket.step'],
          specs: {
            quantity: 5,
            material: 'Aluminum',
            finish: 'Anodized',
            other: 'irrelevant',
          },
        },
        quote: { expires_at: '2026-03-20T12:00:00Z' },
      })
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ items: [] }))
  vi.stubGlobal('fetch', request)
  await account.refresh()
  render(manufacturingList())
  expect(screen.getByText('Workshop')).toBeVisible()
  expect(screen.getByText('In production')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  const search = screen.getByRole('searchbox', {
    name: 'Search manufacturing jobs',
  })
  fireEvent.change(search, { target: { value: 'Archived' } })
  expect(screen.getByText('No matching jobs')).toBeVisible()
  clickButton('Load more')
  expect(await screen.findByText('Archived')).toBeVisible()
  expect(screen.queryByText('Job c2965d7f')).toBeNull()
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getAllByText('Job c2965d7f')).toHaveLength(1)
  expect(account.history.value.map((item) => item.id)).toEqual([
    jobId,
    'archived-id',
  ])
  expect(String(request.mock.calls[1][0])).toContain('page_token=next-token')
  clickButton(/Job c2965d7f/)
  expect(request).toHaveBeenCalledTimes(2)
  clickButton('View Job Details')
  expect(await screen.findByText('bracket.step')).toBeVisible()
  expect(screen.getByText('Aluminum')).toBeVisible()
  expect(screen.getByText('Quote expires')).toBeVisible()
  expect(screen.queryByText('irrelevant')).toBeNull()
  expect(String(request.mock.calls[2][0])).toContain(
    '/org/factory/jobs/' + jobId
  )
  clickButton('All jobs')
  expect(
    screen.getByRole('searchbox', { name: 'Search manufacturing jobs' })
  ).toBeVisible()
  expect(screen.getByText('Archived')).toBeVisible()
  clickButton('Refresh jobs')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load jobs'
  )
  expect(screen.getByText('Job c2965d7f')).toBeVisible()
  clickButton('Refresh jobs')
  expect(
    await screen.findByText('Get a quote for CNC machining.')
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'View Zoo Manufacturing jobs' })
  ).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(
    request.mock.calls.every(
      ([, init]) => !init?.method || init.method === 'GET'
    )
  ).toBe(true)
  account.dispose()
})

it('opens a linked personal job even if it is not on the first page, and can retry a failed detail', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal account')
  const router = createRouterRegistryService()
  router.setLocation({
    ...router.location.peek(),
    search: '?workspace=manufacture&job=' + jobId,
  })
  await registry.configure([
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, router),
  ])
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ job }))
  vi.stubGlobal('fetch', request)
  render(<ManufacturingJobs />)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('In production')).toBeVisible()
  expect(String(request.mock.calls[0][0])).toContain(
    '/user/factory/jobs/' + jobId
  )
  expect(
    screen.getByRole('link', { name: 'View job in Zoo Manufacturing' })
  ).toHaveAttribute(
    'href',
    expect.stringContaining('/account/manufacturing?job=' + jobId)
  )
  account.dispose()
})

it('opens the linked Studio project in a new Manufacture tab without losing the draft or fetching each job', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', true, 'Workshop')
  const id = cloudProjectId
  const studio = {
    ...job,
    project_id: id,
    current_version_id: 'factory-revision',
    part_count: 2,
  }
  const project = {
    id,
    title: 'Pocket Plate',
    library_id: 'shared',
    revision: 'v8',
  }
  const cloud = testCloud()
  listCloudProjects.mockResolvedValue([project])
  await cloud.listProjects()
  const draft = { delivery: { recipient: 'Person' } }
  seedDraft(account, draft)
  const projects = testProjects()
  await registry.configure([
    workspaces,
    provide(projectSessionService, projects),
    provide(
      factoryService,
      signal({ account, generation: 1, view: createJobView() })
    ),
    provide(routerService, createRouterRegistryService()),
    provide(cloudStorageService, cloud),
    contribute(projectLibraryTypesFacet, () => ({
      type: 'cloud' as const,
      title: 'Zoo Cloud',
      libraries: apiProjectLibraries([
        { id: 'shared', name: 'Shared Projects', org_id: 'org', source: 'zds' },
      ]),
    })),
  ])
  const part = { material: 'Steel', finish: 'Plain', quantity: 1 }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({
        items: [
          studio,
          { ...job, id: 'uploaded', part_count: 1 },
          { ...job, id: 'invalid', project_id: '../bad' },
        ],
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        job: studio,
        project_id: id,
        current_version: {
          id: studio.current_version_id,
          submitted_inputs: {
            parts: [
              { ...part, path: 'plate.kcl', project_version_id: 'savedA' },
              { ...part, path: 'pin.kcl', project_version_id: 'savedB' },
            ],
          },
        },
      })
    )
    .mockResolvedValueOnce(
      Response.json({ items: [{ ...studio, current_version_id: 'changed' }] })
    )
  vi.stubGlobal('fetch', request)
  await account.refresh()
  const router = createMemoryRouter([
    { path: '*', element: manufacturingList() },
  ])
  render(<RouterProvider router={router} />)
  for (const value of ['Pocket Plate', jobId, '']) {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
    expect(screen.getByRole('button', { name: 'Pocket Plate' })).toBeVisible()
  }
  const expand = () => clickButton('Pocket Plate')
  expand()
  const open = () => screen.getByRole('link', { name: 'Open project' })
  expect(screen.getByText('Pocket Plate')).toBeVisible()
  expect(screen.getByText('Shared Projects · 2 parts')).toBeVisible()
  expect(screen.getByText('Job ID: ' + jobId)).toBeVisible()
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(open())
  await vi.waitFor(() =>
    expect(router.state.location).toMatchObject({
      pathname: '/project/' + id,
      search: '?workspace=manufacture',
      state: { newWorkspaceTab: true },
    })
  )
  expect(account.draft.peek()).toBe(draft)
  const route = registry.required(routerService)
  route.setNavigate((href) => {
    const url = new URL(String(href), 'https://test.invalid')
    route.setLocation({
      ...route.location.peek(),
      pathname: url.pathname,
      search: url.search,
    })
  })
  clickButton('View Job Details')
  expect(route.location.peek()).toMatchObject({
    pathname: '/project/' + id,
    search: '?workspace=manufacture&job=' + jobId,
  })
  expect(await screen.findByText('savedA')).toBeVisible()
  expect(screen.getByText('savedB')).toBeVisible()
  expect(screen.getAllByText('Steel')).toHaveLength(2)
  expect(screen.getAllByText('Plain')).toHaveLength(2)
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  expect(screen.queryByText(/^Latest /)).toBeNull()
  expect(screen.queryByText('Updated')).toBeNull()
  expect(request).toHaveBeenCalledTimes(2)
  expect(open()).toHaveAttribute(
    'href',
    '/project/' + id + '?workspace=manufacture'
  )
  clickButton('All jobs')
  expect(route.location.peek()).toMatchObject({
    pathname: '/project/' + id,
    search: '?workspace=manufacture',
  })
  expand()
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  listCloudProjects.mockResolvedValueOnce([{ ...project, revision: 'v9' }])
  await act(async () => {
    await cloud.listProjects()
  })
  expect(screen.queryByText('Latest v9')).toBeNull()
  listCloudProjects.mockResolvedValueOnce([])
  await act(async () => {
    await cloud.listProjects()
  })
  expect(screen.getByText('Project unavailable')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Job c2965d7f' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open project' })).toBeNull()
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  const refreshProjects = () => clickButton('Refresh cloud projects')
  listCloudProjects.mockRejectedValueOnce(new Error('Offline'))
  refreshProjects()
  expect(await screen.findByText('Could not load projects')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open project' })).toBeNull()
  refreshProjects()
  await screen.findByRole('link', { name: 'Open project' })
  await act(async () => {
    await account.refresh()
  })
  expect(screen.queryByText(/^Submitted .+/)).toBeNull()
  expect(request).toHaveBeenCalledTimes(3)
  expect(
    screen.queryByRole('button', { name: 'Manufacturing Workspace' })
  ).toBeNull()
  expect(open()).toBeVisible()
  const opening = projects.openProject({
    contents: { name: project.title, path: '/Plate', children: [] },
    metadata: { title: project.title, readWriteAccess: true },
    storage: { type: 'cloud', projectId: id },
  })
  act(() => {
    registry
      .required(workspaceTabsService)
      .visitProject(
        { scope: 'project', project: { kind: 'cloud', id } },
        opening,
        projects.retain,
        'manufacture'
      )
  })
  expect(screen.getByText('Pocket Plate')).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Open project' })).toBeNull()
  account.dispose()
})

it('keeps a quote after editing a profile and releases it for a different user', async () => {
  const user = signal({ id: 'a', name: 'First' })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [] }))
  )
  registry = new Registry()
  await registry.configure([
    manufacture,
    provide(authService, {
      user,
      token: signal('token'),
      isLoggedIn: signal(true),
    } as unknown as AuthRegistryService),
  ])
  const state = registry.required(factoryService)
  const initial = state.peek()
  if (!('account' in initial)) throw new Error('Missing signed-in session')
  const draft = { parts: [cloudPart('main.kcl')] }
  seedDraft(initial.account, draft)
  user.value = { id: 'a', name: 'Edited' }
  expect(state.peek()).toBe(initial)
  expect(initial.account.draft.peek()).toBe(draft)
  user.value = { id: 'b', name: 'Other' }
  expect(state.peek()).not.toBe(initial)
  expect(initial.account.lifetime.aborted).toBe(true)
  expect(initial.account.draft.peek()).toEqual({})
})

it('keeps the draft through credential and membership refresh but drops it on an organization switch', async () => {
  const token = signal('first')
  const loading = signal(false)
  const current = signal<{ id: string; name: string } | undefined>({
    id: 'one',
    name: 'Shop',
  })
  const error = signal<Error | undefined>()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ items: [] }))
  )
  registry = new Registry()
  await registry.configure([
    manufacture,
    provide(authService, {
      user: signal({ id: 'a' }),
      token,
      isLoggedIn: signal(true),
      organization: { current, loading, error },
    } as unknown as AuthRegistryService),
  ])
  const state = registry.required(factoryService)
  const initial = state.peek()
  if (!('account' in initial)) throw new Error('Missing signed-in session')
  const draft = { parts: [cloudPart('main.kcl')] }
  seedDraft(initial.account, draft)
  token.value = 'second'
  loading.value = true
  expect(initial.account.canReplace(draft)).toBe(false)
  current.value = undefined
  expect(state.peek()).toHaveProperty('message')
  error.value = new Error('Offline')
  loading.value = false
  expect(state.peek()).toHaveProperty('message')
  loading.value = true
  error.value = undefined
  current.value = { id: 'one', name: 'New shop name' }
  loading.value = false
  expect(state.peek()).toBe(initial)
  expect(initial.account.draft.peek()).toBe(draft)
  expect(initial.account.canReplace(draft)).toBe(true)
  expect(initial.account.owner).toBe('New shop name')
  expect(initial.account.clientFor(initial.account.lifetime).token).toBe(
    'second'
  )
  current.value = { id: 'two', name: 'Other shop' }
  expect(initial.account.lifetime.aborted).toBe(true)
  expect(initial.account.draft.peek()).toEqual({})
  expect(state.peek()).not.toBe(initial)
})

it('copies the retained quote source without replacing an unrelated tab', async () => {
  const { approve, navigate, jobs } = await prepareProjectSubmission({
    local: true,
    browseElsewhere: true,
  })
  await approve()
  expect(await screen.findByText('Quote requested')).toBeVisible()
  expect(jobs()).toHaveLength(1)
  expect(uploadProject).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  navigate.mockRejectedValueOnce(new Error('Offline'))
  clickButton('Submit another job')
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not open')
  expect(screen.getByText('Quote requested')).toBeVisible()
  navigate.mockClear()
  clickButton('Submit another job')
  const href = '/project/copy?workspace=manufacture&scope=project'
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledExactlyOnceWith(href, {
      state: {
        workspaceTabId: expect.stringMatching(/^file-tab:/),
        revealArea: expect.objectContaining({ href, areaId: 'manufacturing' }),
      },
    })
  )
  expect(jobs()).toHaveLength(1)
  expect(uploadProject).toHaveBeenCalledOnce()
})

it('refreshes drawing choices after a saved PDF disappears at confirmation', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const files = ['pin.kcl', 'before.pdf']
  const { request } = mockCloudQuote(() => assemblyResponse(files))
  render(openAssembly(projects, { files })('pin.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Add a Part' }))
  await chooseModel('pin.kcl')
  await screen.findByLabelText('Material')
  fillField('Material', 'Aluminum')
  fillField('Finish', 'Anodized')
  fireEvent.click(chooseSupportingPdf('before.pdf'))
  clickButton('Done')
  await advanceToShipping()
  fillFactoryShipping()
  clickButton('Next: Review')
  const submit = await screen.findByRole('button', {
    name: 'Confirm and submit',
  })
  request.mockResolvedValueOnce(
    assemblyResponse(['pin.kcl', 'after.pdf'], 'next-save')
  )
  fireEvent.click(submit)
  expect(await screen.findByRole('alert')).toHaveTextContent('before.pdf')
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false
  )

  clickButton('Edit part details')
  clickButton('Edit pin.kcl')
  const replacement = chooseSupportingPdf('after.pdf')
  expect(replacement).not.toBeChecked()
  expect(screen.queryByRole('checkbox', { name: 'before.pdf' })).toBeNull()
  fireEvent.click(replacement)
  clickButton('Update Part')
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([
    { path: 'after.pdf' },
  ])
  clickButton('Return to Review')
  expect(await screen.findByText('100 Sample Street')).toBeVisible()
  expect(verify).toHaveBeenCalledOnce()
})

it('picks revision PDFs without changing the submitted model or silently replacing a drawing', async () => {
  const account = await projectQuote()
  const model = specified(cloudPart('pin.kcl'))
  const drawing = { path: 'detail.pdf', version: 'submitted-drawing' }
  seedDraft(account, {
    jobId,
    jobVersionId: 'job-save',
    parts: [
      {
        ...model,
        project: { ...model.project, root: '', pdfs: [] },
        drawings: [drawing],
      },
    ],
  })
  const { request } = mockCloudQuote(() =>
    assemblyResponse(['pin.kcl', 'detail.pdf', 'second.pdf'], 'project-save')
  )
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit pin.kcl' }))
  const picker = await screen.findByLabelText('Supporting PDF')
  vi.stubGlobal(
    'confirm',
    vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  )
  fireEvent.change(picker, { target: { value: drawing.path } })
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([drawing])
  fireEvent.change(picker, { target: { value: drawing.path } })
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([drawing])
  expect(
    screen.getByRole('button', { name: 'Update job for review' })
  ).toBeDisabled()
  clickButton('Update Part')
  expect(partsOf(account.draft.peek())[0].drawings).toEqual([
    { path: drawing.path, version: 'project-save' },
  ])
  clickButton('Edit pin.kcl')
  clickButton('Remove PDF')
  fillField('Supporting PDF', 'second.pdf')
  clickButton('Update Part')
  clickButton('Update job for review')
  await screen.findByRole('button', { name: 'Submit revision' })
  expect(account.draft.peek().order?.parts[0]).toMatchObject({
    project: { version: 'save' },
    drawings: [{ path: 'second.pdf', version: 'project-save' }],
  })
  expect(request).toHaveBeenCalledOnce()
})

it('offers saved and one-time addresses and saves a personal address only on request', async () => {
  const projects = testProjects()
  const account = await projectQuote(projects, () => 'save')
  const { request } = mockCloudQuote(() => assemblyResponse(['pin.kcl']))
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum'],
    finishes: ['Anodized'],
    addresses: [
      {
        revision_id: 'saved',
        contact: {
          recipient: 'Person',
          company: 'Sample Co',
          phone: '2025550100',
        },
        postal: {
          street1: '100 Sample Street',
          street2: 'Suite 2',
          city: 'Example',
          state: 'CA',
          zip: '90001',
          country: 'US',
        },
      } as Awaited<ReturnType<typeof account.catalog>>['addresses'][number],
    ],
  })
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(openAssembly(projects)('pin.kcl'))
  fireEvent.click(await screen.findByRole('button', { name: 'Next: Shipping' }))
  expect(
    await screen.findByRole('radio', { name: 'Use a saved address' })
  ).toBeChecked()
  expect(
    screen.getByLabelText('Shipping address', { selector: 'select' })
  ).toHaveValue('saved')
  for (const line of [
    'Person',
    'Sample Co',
    '100 Sample Street',
    'Suite 2',
    'Example, CA 90001',
    'US',
    '2025550100',
  ]) {
    expect(screen.getByText(line)).toBeVisible()
  }
  fireEvent.click(screen.getByRole('radio', { name: 'Enter a new address' }))
  expect(screen.queryByText('Suite 2')).not.toBeInTheDocument()
  fillFactoryShipping()
  const save = screen.getByLabelText('Save this address for future jobs')
  expect(save).not.toBeChecked()
  fireEvent.click(save)
  clickButton('Next: Review')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  )
  await screen.findByText('Quote requested')
  const address = request.mock.calls.find(([url]) =>
    String(url).endsWith('/user/addresses')
  )
  expect(JSON.parse(String(address?.[1]?.body))).toMatchObject({
    is_saved: true,
    postal: { state: 'CA' },
  })
})

it('returns directly to Review with updated parts and the verified delivery', async () => {
  const account = await projectQuote()
  seedDraft(account, {
    parts: [specified(cloudPart('pin.kcl')), specified(cloudPart('shaft.kcl'))],
  })
  render(<JobFormView />)
  await advanceToShipping()
  fillFactoryShipping()
  fireEvent.click(screen.getByLabelText('Request expedited shipping'))
  clickButton('Next: Review')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Edit part details' })
  )
  clickButton('Edit pin.kcl')
  fillField('Quantity', '4')
  clickButton('Return to Review')
  expect(await screen.findByRole('alert')).toHaveTextContent(/save or cancel/i)
  clickButton('Update Part')
  clickButton('Return to Review')
  expect(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  expect(account.draft.peek().order).toMatchObject({
    parts: [{ specs: { quantity: 4 } }, { specs: { quantity: 3 } }],
    expedited: true,
    delivery: { contact: { recipient: 'Person' } },
  })
  expect(verify).toHaveBeenCalledOnce()
  clickButton('Edit shipping details')
  fillField('City', 'Another town')
  clickButton('Next: Review')
  await screen.findByRole('button', { name: 'Confirm and submit' })
  expect(verify).toHaveBeenCalledTimes(2)
})

it.each([
  { action: 'Edit shipping details', replacement: false },
  { action: 'Back', replacement: true },
  { action: 'Edit part details', replacement: false },
])(
  'allows manual entry via $action when the reviewed saved destination disappears',
  async ({ action, replacement }) => {
    const account = await projectQuote()
    const delivery: Awaited<
      ReturnType<typeof account.catalog>
    >['addresses'][number] = {
      id: 'card',
      revision_id: 'retired',
      label: 'Workshop',
      created_at: '2026-12-12',
      updated_at: '2026-12-12',
      can_manage: true,
      is_billing: false,
      is_default_shipping: true,
      is_saved: true,
      contact: { recipient: 'Person', phone: '2025550100' },
      postal: {
        street1: '100 Sample Street',
        street2: '',
        city: 'Example',
        state: 'CA',
        zip: '90001',
        country: 'US',
      },
    }
    const catalog = { materials: ['Aluminum'], finishes: ['Anodized'] }
    vi.mocked(account.catalog)
      .mockResolvedValueOnce({ ...catalog, addresses: [delivery] })
      .mockResolvedValue({
        ...catalog,
        addresses: replacement ? [{ ...delivery, revision_id: 'other' }] : [],
      })
    seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    const view = render(<JobFormView />)
    fireEvent.click(
      await screen.findByRole('button', { name: 'Next: Shipping' })
    )
    clickButton('Next: Review')
    await screen.findByRole('button', { name: 'Edit shipping details' })
    if (action === 'Edit part details') {
      clickButton(action)
      expect(
        screen.getByRole('button', { name: 'Return to Review' })
      ).toBeEnabled()
    }
    view.unmount()
    render(<JobFormView />)
    if (action === 'Edit part details') await advanceToShipping()
    else fireEvent.click(await screen.findByRole('button', { name: action }))
    expect(await screen.findByLabelText('Recipient')).toBeVisible()
    expect(
      screen.queryByLabelText('Shipping address', { selector: 'select' })
    ).toBeNull()
    fillFactoryShipping()
    clickButton('Next: Review')
    await screen.findByRole('button', { name: 'Confirm and submit' })
    expect(account.draft.peek().order?.delivery?.revision_id).toBeUndefined()
  }
)

it.each(['expedited', 'recipient', 'city'])(
  'reuses a created address on retry only for unchanged delivery: $0',
  async (field) => {
    const projects = testProjects()
    const account = await projectQuote(projects, () => 'save')
    const project = () => assemblyResponse(['pin.kcl'])
    const { request } = mockCloudQuote(project)
    seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
    render(openAssembly(projects)('pin.kcl'))
    await advanceToShipping()
    fillFactoryShipping()
    fireEvent.click(screen.getByLabelText('Save this address for future jobs'))
    clickButton('Next: Review')
    request
      .mockResolvedValueOnce(project())
      .mockResolvedValueOnce(
        Response.json({ id: 'saved', revision_id: 'created' }, { status: 201 })
      )
      .mockResolvedValueOnce(
        Response.json({ message: 'Please retry' }, { status: 422 })
      )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm and submit' })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Please retry')
    clickButton('Edit shipping details')
    if (field === 'expedited')
      fireEvent.click(screen.getByLabelText('Request expedited shipping'))
    else fillField(field === 'recipient' ? 'Recipient' : 'City', 'Changed')
    clickButton('Next: Review')
    fireEvent.click(
      await screen.findByRole('button', { name: 'Confirm and submit' })
    )
    await screen.findByText('Quote requested')
    const writes = request.mock.calls.filter(([url]) =>
      String(url).endsWith('/user/addresses')
    )
    expect(writes).toHaveLength(field === 'expedited' ? 1 : 2)
    expect(
      await submittedParts(
        request.mock.calls
          .filter(([url]) => String(url).endsWith('/factory/jobs'))
          .slice(1)
      )
    ).toMatchObject({
      shipping_address_revision_id:
        field === 'expedited' ? 'created' : 'saved-address',
    })
  }
)

it('blocks unverified addresses and allows a retry without submitting a job', async () => {
  const account = await projectQuote()
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  await advanceToShipping()
  fillFactoryShipping()
  verify.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
    status: 'invalid',
    code: 'invalid',
    message: 'Check the street.',
    errors: [],
  })
  for (const [message, rejected] of [
    [/temporarily unavailable/, false],
    [/Check the street/, true],
  ] as const) {
    clickButton('Next: Review')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(alert.textContent?.includes('Check your shipping address')).toBe(
      rejected
    )
    expect(screen.getByLabelText('Street address')).toHaveValue(
      '100 Sample Street'
    )
    expect(alert).toHaveFocus()
    expect(account.draft.peek().order).toBeUndefined()
  }
  clickButton('Next: Review')
  expect(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  expect(verify).toHaveBeenCalledTimes(3)
})

it('checks saved addresses and only reviews an explicitly accepted correction without its old revision', async () => {
  const account = await projectQuote()
  const contact = { recipient: 'Person', phone: '2025550100' }
  const postal = {
    street1: '100 Sample Street',
    street2: '',
    city: 'Example',
    state: 'CA',
    zip: '90001',
    country: 'US' as const,
  }
  vi.mocked(account.catalog).mockResolvedValue({
    materials: ['Aluminum'],
    finishes: ['Anodized'],
    addresses: [
      {
        revision_id: 'saved',
        contact,
        postal,
      } as Awaited<ReturnType<typeof account.catalog>>['addresses'][number],
    ],
  })
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  fireEvent.click(await screen.findByRole('button', { name: 'Next: Shipping' }))
  const suggested = { ...postal, street1: '100 SAMPLE ST' }
  verify.mockResolvedValue({ status: 'verified', postal: suggested })
  clickButton('Next: Review')
  expect(await screen.findByRole('dialog')).toHaveTextContent('100 SAMPLE ST')
  expect(account.draft.peek().order).toBeUndefined()
  clickButton('Edit address')
  expect(await screen.findByLabelText('Street address')).toHaveValue(
    postal.street1
  )
  fireEvent.click(screen.getByRole('radio', { name: 'Use a saved address' }))
  clickButton('Next: Review')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Use suggested address' })
  )
  expect(
    await screen.findByRole('button', { name: 'Confirm and submit' })
  ).toBeEnabled()
  const delivery = account.draft.peek().order?.delivery
  expect(delivery).toMatchObject({ contact, postal: suggested })
  expect(delivery?.revision_id).toBeUndefined()
  expect(delivery?.saveAddress).not.toBe(true)
  clickButton('Edit shipping details')
  expect(await screen.findByLabelText('Street address')).toHaveValue(
    suggested.street1
  )
})

it('shares one verification request and ignores a late answer after replacing the draft', async () => {
  const account = await projectQuote()
  seedDraft(account, { parts: [specified(cloudPart('pin.kcl'))] })
  render(<JobFormView />)
  await advanceToShipping()
  fillFactoryShipping()
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof verify>>>()
  verify.mockReturnValueOnce(pending.promise)
  const second = within(render(<JobFormView />).container)
  const buttons = await screen.findAllByRole('button', { name: 'Next: Review' })
  await second.findByRole('button', { name: 'Next: Review' })
  fireEvent.click(buttons[0])
  const blocked = second.getByRole('button', { name: 'Verifying address…' })
  expect(blocked).toBeDisabled()
  fireEvent.click(blocked)
  expect(verify).toHaveBeenCalledOnce()
  act(() => seedDraft(account, {}))
  await act(async () =>
    pending.resolve({
      status: 'verified',
      postal: {
        country: 'US',
        street1: 'Corrected',
        city: 'Example',
        state: 'CA',
        zip: '90210',
      },
    })
  )
  expect(account.draft.peek()).toEqual({})
  expect(account.pending.peek()).toBe(false)
  expect(screen.queryByRole('dialog')).toBeNull()
})
