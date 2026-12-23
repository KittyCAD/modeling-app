import { pendingPartsOf } from '@src/lib/manufacturing/draft'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { signal } from '@preact/signals-core'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import {
  factoryService,
  createJobView,
} from '@src/lib/manufacturing/registry/contract'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { provide, Registry } from 'plankton'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import editors from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import * as fileTree from '@src/lib/projectSession/next/fileTree'
import { PartPicker, usePartPicker } from '@src/lib/manufacturing/PartPicker'
import { PartsStep } from '@src/lib/manufacturing/PartsStep'
import type * as PartModule from '@src/lib/manufacturing/part'
import type { Part } from '@src/lib/manufacturing/part'
import { checkBodies } from '@src/lib/manufacturing/bodyCheck'

vi.mock('@src/lib/manufacturing/bodyCheck', () => ({
  checkBodies: vi.fn(async () => new Map()),
}))

let registry: Registry
const imports = vi.hoisted(() => vi.fn<(data: Blob) => Promise<string[]>>())
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    fileOperations: { stat: async () => ({ kind: 'file' }) },
  }),
}))
vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/manufacturing/part', async (importOriginal) => ({
  ...(await importOriginal<typeof PartModule>()),
  readImports: () => imports,
}))
beforeEach(() => {
  vi.stubEnv('VITE_ZOO_BASE_DOMAIN', 'manufacturing.example')
  vi.mocked(checkBodies).mockReset()
  imports
    .mockReset()
    .mockImplementation(async (data) =>
      (await data.text()) === 'model' ? ['insert.kcl'] : []
    )
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
  vi.unstubAllEnvs()
})

function openBracket(
  projects: ReturnType<typeof createProjectSessionService>,
  names: string[],
  cloudProjectId?: string
) {
  const root = cloudProjectId ? '/cloud/' + cloudProjectId : '/Bracket'
  return projects.openProject({
    storage: cloudProjectId
      ? { type: 'cloud', projectId: cloudProjectId }
      : undefined,
    contents: {
      name: 'Bracket',
      path: root,
      children: names.map((name) => ({
        name,
        path: root + '/' + name,
        children: null,
      })),
    },
    metadata: { title: 'Bracket', readWriteAccess: true },
  })
}

it('captures project STEP or KCL with imports and PDFs without changing the editor', async () => {
  registry = new Registry()
  const readFile = vi.fn(async (path: string) =>
    new TextEncoder().encode(path.endsWith('/insert.kcl') ? 'insert' : 'model')
  )
  const writeFile = vi.fn()
  const projects = createProjectSessionService({ readFile, writeFile })
  await registry.configure([provide(projectSessionService, projects), editors])
  const opening = openBracket(projects, [
    'other.kcl',
    'main.kcl',
    'insert.kcl',
    'insert.STEP',
    'drawing.pdf',
    'notes.txt',
  ])
  const editor = requireSuccess(
    registry
      .required(editorsService)
      .openEditor('/Bracket/main.kcl', 'working copy')
  )
  const select = vi.fn<(part: Part) => void>()
  const picker = (activePath?: string) => (
    <PartPicker binding={{ opening, activePath }} select={select} />
  )
  const view = render(picker())
  expect(screen.queryByText('Use this model')).toBeNull()
  view.rerender(picker('notes.txt'))
  expect(screen.queryByText('Use this model')).toBeNull()
  view.rerender(picker('insert.STEP'))
  expect(
    screen.queryByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeNull()
  expect(readFile).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use this model' }))
  await vi.waitFor(() => expect(select).toHaveBeenCalledOnce())
  expect(select.mock.calls[0][0].files.map((file) => file.path)).toEqual([
    'insert.STEP',
  ])
  expect(imports).not.toHaveBeenCalled()
  select.mockClear()
  readFile.mockClear()
  view.rerender(picker('main.kcl'))
  expect(screen.getByText('main.kcl')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Use this model' }))
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: 'updated' },
  })
  await vi.waitFor(() => expect(select).toHaveBeenCalledOnce())
  expect(select.mock.calls[0][0].project.root).toBe('/Bracket')
  const { files, project } = select.mock.calls[0][0]
  expect(project).toEqual({ root: '/Bracket', pdfs: ['drawing.pdf'] })
  expect(files.map((file) => file.path)).toEqual(['main.kcl', 'insert.kcl'])
  expect(await files[0].data.text()).toBe('model')
  expect(await files[1].data.text()).toBe('insert')
  expect(editor.contents.value).toBe('updated')
  expect(readFile).toHaveBeenCalledTimes(2)
  expect(writeFile).not.toHaveBeenCalled()
})

it('directs standalone files to the portal without offering an upload action', () => {
  registry = new Registry()
  const select = vi.fn()
  const { container } = render(<PartPicker select={select} />)
  expect(screen.getByText(/Open a project from Libraries/)).toBeVisible()
  expect(
    screen.getByText(/upload one KCL file or up to 100 STEP or STP files/)
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toHaveAttribute(
    'href',
    'https://manufacturing.example/manufacturing/portal'
  )
  expect(screen.queryByRole('button', { name: 'Choose file' })).toBeNull()
  expect(container.querySelector('input[type="file"]')).toBeNull()
  const picker = screen.getByText(/Open a project from Libraries/)
  fireEvent.drop(picker, {
    dataTransfer: { files: [new File(['geometry'], 'insert.stp')] },
  })
  fireEvent.drop(picker, {
    dataTransfer: { files: [new File(['source'], 'standalone.kcl')] },
  })
  expect(select).not.toHaveBeenCalled()
})

it('asks for the finished model as a project STEP without using the KCL import', async () => {
  registry = new Registry()
  imports.mockResolvedValue(['insert.step'])
  const readFile = vi.fn(async () => new TextEncoder().encode('model'))
  const projects = createProjectSessionService({ readFile, writeFile: vi.fn() })
  await registry.configure([provide(projectSessionService, projects)])
  const opening = openBracket(projects, ['main.kcl', 'insert.step'])
  const select = vi.fn()
  render(
    <PartPicker binding={{ opening, activePath: 'main.kcl' }} select={select} />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Use this model' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /export the finished part as STEP, including your edits.*choose it from Project Files/i
  )
  expect(
    screen.queryByRole('link', { name: 'Zoo Manufacturing web portal' })
  ).toBeNull()
  expect(readFile.mock.calls).toEqual([['/Bracket/main.kcl']])
  expect(select).not.toHaveBeenCalled()
})

async function openPickerProject() {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal')
  const factoryState = signal({ account, generation: 1, view: createJobView() })
  const projects = createProjectSessionService({
    readFile: vi.fn(async (path: string) =>
      new TextEncoder().encode(
        path.endsWith('/insert.kcl') ? 'insert' : 'model'
      )
    ),
    writeFile: vi.fn(),
  })
  await registry.configure([
    provide(projectSessionService, projects),
    editors,
    workspaces,
    provide(factoryService, factoryState),
  ])
  const opening = openBracket(projects, [
    'main.kcl',
    'flange.kcl',
    'insert.kcl',
    'insert.stp',
  ])
  const tabs = registry.required(workspaceTabsService)
  const project = {
    kind: 'local' as const,
    path: opening.project.peek().contents.path,
  }
  function visit(path?: string) {
    tabs.visitProject(
      path
        ? { scope: 'file', file: { project, path } }
        : { scope: 'project', project },
      opening,
      projects.retain,
      'modeling',
      tabs.activeId.peek()
    )
  }
  visit('flange.kcl')
  return { account, visit, opening, factoryState, projects }
}

it('lists saved project models and can choose a model other than the active editor', async () => {
  const { account, opening } = await openPickerProject()
  const select = vi.fn<(part: Part) => void>()
  const { result } = renderHook(() =>
    usePartPicker({ binding: { opening, activePath: 'flange.kcl' }, select })
  )
  expect(result.current.entries).toEqual([
    'main.kcl',
    'flange.kcl',
    'insert.kcl',
    'insert.stp',
  ])
  expect(result.current.selected).toBe('flange.kcl')
  await act(() => result.current.chooseProjectPart('missing.stp'))
  expect(select).not.toHaveBeenCalled()
  expect(result.current.error).toMatch(/Choose a saved model/)
  await act(() => result.current.chooseProjectPart('main.kcl'))
  expect(checkBodies).toHaveBeenCalledOnce()
  const [chosen] = vi.mocked(checkBodies).mock.calls[0][2]
  expect(chosen.entry).toBe('main.kcl')
  expect(chosen.files.map((f) => f.path)).toEqual(['main.kcl', 'insert.kcl'])
  expect(select).toHaveBeenCalledOnce()
  expect(select).toHaveBeenCalledWith({
    source: 'Bracket',
    entry: 'main.kcl',
    project: { root: '/Bracket', pdfs: [] },
    files: [],
  })
  account.dispose()
})

it('discards a late body check when the chosen tab changes', async () => {
  const { account, opening, visit } = await openPickerProject()
  const select = vi.fn()
  const response =
    Promise.withResolvers<Awaited<ReturnType<typeof checkBodies>>>()
  vi.mocked(checkBodies).mockReturnValueOnce(response.promise)
  const { result } = renderHook(() =>
    usePartPicker({ binding: { opening, activePath: 'flange.kcl' }, select })
  )
  await act(async () => {
    const checking = result.current.chooseProjectPart('main.kcl')
    await vi.waitFor(() => expect(checkBodies).toHaveBeenCalledOnce())
    expect(account.readingPart.peek()).toBeDefined()
    visit('insert.kcl')
    response.resolve(new Map())
    await checking
  })
  expect(select).not.toHaveBeenCalled()
  expect(account.readingPart.peek()).toBeUndefined()
  account.dispose()
})

it('requires an explicit model choice in a project tab with no active editor', async () => {
  const { account, opening, visit } = await openPickerProject()
  visit()
  const select = vi.fn()
  const { result } = renderHook(() =>
    usePartPicker({ binding: { opening }, select })
  )
  expect(result.current.selected).toBeUndefined()
  expect(result.current.entries).toContain('main.kcl')
  await act(() => result.current.chooseProjectPart())
  expect(select).not.toHaveBeenCalled()
  await act(() => result.current.chooseProjectPart('main.kcl'))
  expect(select).toHaveBeenCalledWith(
    expect.objectContaining({ entry: 'main.kcl' })
  )
  account.dispose()
})

it.each(['tab file', 'project listing', 'active project', 'account'])(
  'rejects an explicit choice if its %s changes during capture',
  async (change) => {
    const { account, opening, visit, projects, factoryState } =
      await openPickerProject()
    const another = createFactoryAccount(
      'another-test',
      false,
      'Another account'
    )
    const select = vi.fn()
    const { result } = renderHook(() =>
      usePartPicker({ binding: { opening, activePath: 'flange.kcl' }, select })
    )
    await act(async () => {
      const reading = result.current.chooseProjectPart('main.kcl')
      if (change === 'tab file') visit('insert.kcl')
      else if (change === 'project listing')
        projects.applyFileMutation(opening, {
          type: 'renamed',
          source: '/Bracket/main.kcl',
          destination: '/Bracket/renamed.kcl',
        })
      else if (change === 'active project')
        openBracket(projects, ['main.kcl'], 'another-project')
      else
        factoryState.value = {
          account: another,
          generation: 2,
          view: createJobView(),
        }
      await reading
    })
    expect(select).not.toHaveBeenCalled()
    account.dispose()
    another.dispose()
  }
)

it('shares one project traversal across pending cards and refreshes both on rename', async ({
  onTestFinished,
}) => {
  const { account, opening, projects } = await openPickerProject()
  account.addPendingPart(account.draft.peek(), opening)
  account.addPendingPart(account.draft.peek(), opening)
  const list = vi.spyOn(fileTree, 'listProjectFiles')
  onTestFinished(() => {
    list.mockRestore()
    account.dispose()
  })
  render(
    <PartsStep
      account={account}
      binding={{ opening }}
      catalog={{ materials: [], finishes: [], addresses: [] }}
      onNext={() => undefined}
    />
  )
  expect(list).toHaveBeenCalledOnce()
  expect(screen.getAllByRole('option', { name: 'main.kcl' })).toHaveLength(2)
  act(() => {
    projects.applyFileMutation(opening, {
      type: 'renamed',
      source: '/Bracket/main.kcl',
      destination: '/Bracket/renamed.kcl',
    })
  })
  expect(screen.queryByRole('option', { name: 'main.kcl' })).toBeNull()
  expect(screen.getAllByRole('option', { name: 'renamed.kcl' })).toHaveLength(2)
})

it('analyzes each pending selection independently and ignores canceled results', async () => {
  const { account, opening } = await openPickerProject()
  const first = account.addPendingPart(account.draft.peek(), opening)
  const second = account.addPendingPart(account.draft.peek(), opening)
  if (!first || !second) throw new Error('Expected pending parts')
  const response =
    Promise.withResolvers<Awaited<ReturnType<typeof checkBodies>>>()
  vi.mocked(checkBodies).mockReturnValueOnce(response.promise)
  const { result, unmount } = renderHook(() =>
    usePartPicker({ binding: { opening }, cardId: first })
  )
  const other = renderHook(() =>
    usePartPicker({ binding: { opening }, cardId: second })
  )
  let read: Promise<void> | undefined
  await act(async () => {
    read = result.current.chooseProjectPart('main.kcl')
    await vi.waitFor(() => expect(checkBodies).toHaveBeenCalledOnce())
  })
  expect(result.current.busy).toBe(true)
  expect(other.result.current.busy).toBe(false)
  await act(() => other.result.current.chooseProjectPart('flange.kcl'))
  expect(checkBodies).toHaveBeenCalledTimes(2)
  const selected = () =>
    pendingPartsOf(account.draft.peek()).map((card) => card.part?.entry)
  expect(selected()).toEqual([undefined, 'flange.kcl'])
  unmount()
  expect(vi.mocked(checkBodies).mock.calls[0][3].aborted).toBe(true)
  response.resolve(new Map())
  await read
  expect(selected()).toEqual([undefined, 'flange.kcl'])
  expect(pendingPartsOf(account.draft.peek())[0].reading).toBeUndefined()
  other.unmount()
  account.dispose()
})

it('captures from a retained draft opening while another project is selected', async () => {
  const { account, opening, projects } = await openPickerProject()
  const select = vi.fn()
  act(() => {
    const id = account.addPendingPart(account.draft.peek(), opening)
    if (!id) throw new Error('Expected a pending part')
    const signal = new AbortController().signal
    account.startPartRead(account.draft.peek(), id, 'main.kcl', signal, opening)
    account.finishPartRead(id, signal, {
      project: { root: '/Bracket', pdfs: [] },
      entry: 'main.kcl',
      source: 'Bracket',
      files: [],
    })
    openBracket(projects, ['plate.kcl'], 'plate')
  })
  const { result } = renderHook(() =>
    usePartPicker({ binding: { opening }, select })
  )
  expect(result.current.entries).toContain('main.kcl')
  expect(result.current.entries).not.toContain('plate.kcl')
  await act(() => result.current.chooseProjectPart('main.kcl'))
  expect(select).toHaveBeenCalledWith(
    expect.objectContaining({ entry: 'main.kcl' })
  )
  account.dispose()
})
