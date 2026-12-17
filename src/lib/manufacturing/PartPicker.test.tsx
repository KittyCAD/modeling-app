import '@src/lib/projectSession/next/testFeature'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { signal } from '@preact/signals-core'
import { MakePart } from '@src/lib/manufacturing/MakePart'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { area } from '@src/lib/workspaces/presets'
import { provide, Registry } from 'plankton'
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

async function makeFromDesign(activePath = 'flange.kcl') {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal')
  const submit = vi.spyOn(account, 'submit')
  const projects = createProjectSessionService({
    readFile: vi.fn(async () => new TextEncoder().encode('insert')),
    writeFile: vi.fn(),
  })
  await registry.configure([
    provide(projectSessionService, projects),
    editors,
    workspaces,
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
  visit(activePath)
  const select = vi
    .fn<(id: string) => Promise<void>>()
    .mockResolvedValue(undefined)
  tabs.library.management.value = {
    options: ['manufacture-kcl', 'manufacture-file'].map((id) => ({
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
  const show = () => render(<MakePart binding={{ opening, activePath }} />)
  return { account, submit, visit, select, editor, show }
}

it('opens the exact active part and its imports for review, without submitting', async () => {
  const { account, submit, select, editor, show } = await makeFromDesign()
  show()
  fireEvent.click(
    screen.getByRole('button', { name: 'Manufacture your design' })
  )
  editor.dispatch({
    changes: { from: 0, to: editor.state.doc.length, insert: 'later edit' },
  })
  await vi.waitFor(() => expect(select).toHaveBeenCalledWith('manufacture-kcl'))
  const { part, projectRoot } = account.draft.peek()
  expect(projectRoot).toBe('/Bracket')
  expect(part?.entry).toBe('flange.kcl')
  expect(part?.files.map((file) => file.path)).toEqual([
    'flange.kcl',
    'insert.step',
  ])
  expect(await part?.files[0].data.text()).toBe('unsaved flange')
  expect(submit).not.toHaveBeenCalled()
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
