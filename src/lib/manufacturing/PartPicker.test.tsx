import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { signal } from '@preact/signals-core'
import { MakePart } from '@src/lib/manufacturing/MakePart'
import { factoryJobsFacet } from '@src/lib/home/registry/contract'
import { GlobalFactoryArea } from '@src/lib/manufacturing/FactoryArea'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { area } from '@src/lib/workspaces/presets'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { contribute, provide, Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import editors from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { PartPicker } from '@src/lib/manufacturing/PartPicker'
import type * as PartModule from '@src/lib/manufacturing/part'
import type { Part } from '@src/lib/manufacturing/part'

let registry: Registry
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
  readImports: () => async () => ['insert.step'],
}))
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

it('freezes the live KCL buffer and imported bytes, leaving the rest of the project and its editor untouched', async () => {
  registry = new Registry()
  const readFile = vi.fn(async () => new TextEncoder().encode('insert'))
  const writeFile = vi.fn()
  const projects = createProjectSessionService({ readFile, writeFile })
  await registry.configure([provide(projectSessionService, projects), editors])
  const opening = requireSuccess(
    projects.openProject({
      contents: {
        name: 'Bracket',
        path: '/Bracket',
        children: ['other.kcl', 'main.kcl', 'insert.step', 'notes.txt'].map(
          (name) => ({ name, path: '/Bracket/' + name, children: null })
        ),
      },
      metadata: { title: 'Bracket', readWriteAccess: true },
    })
  )
  const editor = requireSuccess(
    registry
      .required(editorsService)
      .openEditor('/Bracket/main.kcl', 'working copy')
  )
  const select = vi.fn<(part: Part, projectRoot?: string) => void>()
  const picker = (activePath?: string) => (
    <PartPicker binding={{ opening, activePath }} select={select} />
  )
  const view = render(picker())
  expect(screen.queryByText('Use this model')).toBeNull()
  view.rerender(picker('notes.txt'))
  expect(screen.queryByText('Use this model')).toBeNull()
  view.rerender(picker('main.kcl'))
  expect(screen.getByText('main.kcl')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Use this model' }))
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: 'updated' },
  })
  await vi.waitFor(() => expect(select).toHaveBeenCalledOnce())
  expect(select.mock.calls[0][1]).toBe('/Bracket')
  const files = select.mock.calls[0][0].files
  expect(files.map((file) => file.path)).toEqual(['main.kcl', 'insert.step'])
  expect(await files[0].data.text()).toBe('working copy')
  expect(await files[1].data.text()).toBe('insert')
  expect(editor.contents.value).toBe('updated')
  expect(readFile).toHaveBeenCalledTimes(1)
  expect(writeFile).not.toHaveBeenCalled()
})

const options = { materials: ['6061 Aluminum'], finishes: ['As machined'] }
const jobId = 'c2965d7f-9f7d-40c3-8f02-d3d6c53a8bad'

async function makeFromDesign(activePath: string | null = 'flange.kcl') {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal')
  vi.spyOn(account, 'options').mockResolvedValue(options)
  vi.spyOn(account, 'catalog').mockResolvedValue({ ...options, addresses: [] })
  const submit = vi.spyOn(account, 'submit')
  const projects = createProjectSessionService({
    readFile: vi.fn(async () => new TextEncoder().encode('insert')),
    writeFile: vi.fn(),
  })
  const router = createRouterRegistryService()
  const navigate = vi.fn()
  router.setNavigate(navigate)
  await registry.configure([
    provide(routerService, router),
    provide(projectSessionService, projects),
    editors,
    workspaces,
    contribute(factoryJobsFacet, () => [
      { id: jobId, title: 'Bracket', status: 'In production' },
    ]),
    provide(factoryService, signal({ account, generation: 1 })),
  ])
  const opening = projects.openProject({
    contents: {
      name: 'Bracket',
      path: '/Bracket',
      children: ['main.kcl', 'flange.kcl', 'insert.step'].map((name) => ({
        name,
        path: '/Bracket/' + name,
        children: null,
      })),
    },
    metadata: { title: 'Bracket', readWriteAccess: true },
  })
  const tabs = registry.required(workspaceTabsService)
  function visit(path: string) {
    tabs.visitProject(
      {
        scope: 'file',
        file: { project: { kind: 'local', path: '/Bracket' }, path },
      },
      opening,
      projects.retain,
      'modeling',
      tabs.activeId.peek()
    )
  }
  if (activePath) visit(activePath)
  else
    tabs.visitProject(
      { scope: 'project', project: { kind: 'local', path: '/Bracket' } },
      opening,
      projects.retain,
      'project'
    )
  const select = vi
    .fn<(id: string) => Promise<void>>()
    .mockResolvedValue(undefined)
  tabs.library.management.value = {
    options: [
      'manufacture-project',
      'manufacture-kcl',
      'manufacture-file',
      'manufacture',
    ].map((id) => ({
      id,
      label: 'Manufacture',
      defaultVersion: 4,
      defaultScope: 'file',
      layout: area('job', 'project', 'factory.part'),
    })),
    select,
  }
  const editor = requireSuccess(
    registry
      .required(editorsService)
      .openEditor('/Bracket/flange.kcl', 'unsaved flange')
  )
  const show = () =>
    render(
      <MakePart binding={{ opening, activePath: activePath ?? undefined }} />
    )
  return { account, submit, visit, select, editor, show, tabs, navigate }
}

async function enterSpecs() {
  await screen.findByRole('option', { name: '6061 Aluminum' })
  for (const [label, value] of Object.entries({
    Material: '6061 Aluminum',
    Finish: 'As machined',
    Quantity: '7',
  }))
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

it('opens the exact active part and its imports for review, without submitting', async () => {
  const { account, submit, select, editor, show } = await makeFromDesign()
  show()
  expect(
    screen.getByRole('button', { name: /Bracket.*In production/ })
  ).toHaveAttribute('type', 'button')
  expect(screen.getByRole('button', { name: 'Recent Jobs' })).toHaveAttribute(
    'type',
    'button'
  )
  expect(
    screen.queryByRole('button', { name: 'Submit Factory Job' })
  ).toBeNull()
  await enterSpecs()
  expect(account.draft.peek()).toEqual({})
  fireEvent.click(
    screen.getByRole('button', { name: 'Manufacture your design' })
  )
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: 'later edit' },
  })
  await vi.waitFor(() => expect(select).toHaveBeenCalledWith('manufacture-kcl'))
  const { part, projectRoot } = account.draft.peek()
  expect(projectRoot).toBe('/Bracket')
  expect(account.draft.peek().fields).toEqual({
    material: '6061 Aluminum',
    finish: 'As machined',
    quantity: '7',
  })
  expect(part?.entry).toBe('flange.kcl')
  expect(part?.files.map((file) => file.path)).toEqual([
    'flange.kcl',
    'insert.step',
  ])
  expect(await part?.files[0].data.text()).toBe('unsaved flange')
  expect(submit).not.toHaveBeenCalled()
  account.dispose()
})

it('carries a different chosen project part and its quick specs into Manufacture', async () => {
  const { account, editor, navigate, show, submit, tabs } =
    await makeFromDesign()
  const view = show()
  await enterSpecs()
  fireEvent.change(screen.getByRole('combobox', { name: 'Project part' }), {
    target: { value: 'insert.step' },
  })
  expect(account.draft.peek()).toEqual({})
  fireEvent.click(
    screen.getByRole('button', { name: 'Manufacture your design' })
  )
  await vi.waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(
      '/local/%2FBracket?file=insert.step&workspace=manufacture-file',
      { state: { workspaceTabId: tabs.activeId.peek() } }
    )
  )
  expect(account.draft.peek().part?.entry).toBe('insert.step')
  expect(await account.draft.peek().part?.files[0].data.text()).toBe('insert')
  expect(editor.contents.value).toBe('unsaved flange')
  view.rerender(<GlobalFactoryArea />)
  expect(await screen.findByLabelText('Quantity')).toHaveValue(7)
  expect(screen.getByLabelText('Material')).toHaveValue('6061 Aluminum')
  expect(screen.getByLabelText('Finish')).toHaveValue('As machined')
  expect(submit).not.toHaveBeenCalled()
  account.dispose()
})

it('uses the chosen unsaved KCL model and imports with no active file', async () => {
  const { account, navigate, show, submit, tabs } = await makeFromDesign(null)
  show()
  await enterSpecs()
  fireEvent.change(screen.getByRole('combobox', { name: 'Project part' }), {
    target: { value: 'flange.kcl' },
  })
  fireEvent.click(
    screen.getByRole('button', { name: 'Manufacture your design' })
  )
  await vi.waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(
      '/local/%2FBracket?file=flange.kcl&workspace=manufacture-kcl',
      { state: { workspaceTabId: tabs.activeId.peek() } }
    )
  )
  const { part, fields } = account.draft.peek()
  expect(part?.files.map((file) => file.path)).toEqual([
    'flange.kcl',
    'insert.step',
  ])
  expect(await part?.files[0].data.text()).toBe('unsaved flange')
  expect(fields?.quantity).toBe('7')
  expect(submit).not.toHaveBeenCalled()
  account.dispose()
})

it('opens an existing job beside the active file without replacing a quote', async () => {
  const { account, editor, navigate, show, submit, tabs } =
    await makeFromDesign()
  const draft = { fields: { quantity: '3' } }
  account.draft.value = draft
  show()
  await enterSpecs()
  fireEvent.click(
    screen.getByRole('button', { name: /Bracket.*In production/ })
  )
  expect(navigate).toHaveBeenCalledWith(
    '/local/%2FBracket?file=flange.kcl&workspace=manufacture-kcl&job=' + jobId,
    { state: { workspaceTabId: tabs.activeId.peek() } }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Recent Jobs' }))
  expect(navigate).toHaveBeenLastCalledWith(
    '/local/%2FBracket?file=flange.kcl&workspace=manufacture-kcl&action=recent-jobs',
    { state: { workspaceTabId: tabs.activeId.peek() } }
  )
  expect(account.draft.peek()).toBe(draft)
  expect(editor.contents.value).toBe('unsaved flange')
  expect(submit).not.toHaveBeenCalled()
  account.dispose()
})

it.each(['Design', 'Manufacture'])(
  'keeps Design quote choices when a part is dropped in %s',
  async (where) => {
    const { account, select, submit } = await makeFromDesign()
    const tabs = registry.required(workspaceTabsService)
    tabs.visitHome('/home', 'home', 'home', 'Design')
    const view = render(<MakePart />)
    await enterSpecs()
    const drop = async (label: string) => {
      fireEvent.drop(screen.getByText(label), {
        dataTransfer: { files: [new File(['part'], 'link.step')] },
      })
      await screen.findByText('link.step')
    }
    if (where === 'Design') await drop('Drop a model')
    expect(account.draft.peek()).toEqual({})
    expect(account.catalog).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', { name: 'Manufacture your design' })
    )
    await vi.waitFor(() => expect(select).toHaveBeenCalledWith('manufacture'))
    view.unmount()
    render(<GlobalFactoryArea />)
    if (where === 'Manufacture') await drop('Drop a part or assembly here')
    expect(await screen.findByLabelText('Material')).toHaveValue(
      '6061 Aluminum'
    )
    expect(screen.getByLabelText('Finish')).toHaveValue('As machined')
    expect(screen.getByLabelText('Quantity')).toHaveValue(7)
    expect(account.draft.peek().part?.entry).toBe('link.step')
    expect(submit).not.toHaveBeenCalled()
    account.dispose()
  }
)

it('can retry loading options without losing a selected file', async () => {
  const { account } = await makeFromDesign()
  vi.mocked(account.options).mockRejectedValueOnce(new Error('Offline'))
  render(<MakePart />)
  const retry = await screen.findByRole('button', { name: 'Retry' })
  fireEvent.change(screen.getByLabelText('Part file'), {
    target: { files: [new File(['gear'], 'gear.stp')] },
  })
  await screen.findByText('gear.stp')
  fireEvent.click(retry)
  await screen.findByLabelText('Finish')
  expect(screen.getByText('gear.stp')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Remove file' }))
  expect(screen.getByRole('button', { name: 'Choose file' })).toBeVisible()
  expect(account.draft.peek()).toEqual({})
  account.dispose()
})

it('preserves a different job until replacement is confirmed and restores it if navigation fails', async () => {
  const { account, select, show } = await makeFromDesign('insert.step')
  const previous = {
    projectRoot: '/Other',
    part: {
      source: 'Other',
      entry: 'insert.step',
      files: [],
      capturedAt: new Date(),
    },
    fields: { quantity: '4' },
  }
  account.draft.value = previous
  show()
  fireEvent.click(
    screen.getByRole('button', { name: 'Manufacture your design' })
  )
  expect(select).not.toHaveBeenCalled()
  expect(account.draft.peek()).toBe(previous)
  select.mockRejectedValueOnce(new Error('Navigation failed'))
  fireEvent.click(screen.getByRole('button', { name: 'Replace draft' }))
  await screen.findByText(/Could not open Manufacture/)
  expect(select).toHaveBeenCalledWith('manufacture-file')
  expect(account.draft.peek()).toBe(previous)
  account.dispose()
})

it('does not replace the draft or navigate if the active file changes during capture', async () => {
  const { account, select, visit, show } = await makeFromDesign()
  show()
  fireEvent.click(
    screen.getByRole('button', { name: 'Manufacture your design' })
  )
  visit('main.kcl')
  await screen.findByText('The model or quote changed. Try again.')
  expect(select).not.toHaveBeenCalled()
  expect(account.draft.peek()).toEqual({})
  account.dispose()
})
