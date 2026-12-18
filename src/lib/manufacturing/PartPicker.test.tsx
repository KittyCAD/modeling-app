import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { signal } from '@preact/signals-core'
import { GlobalFactoryArea } from '@src/lib/manufacturing/FactoryArea'
import { createFactoryAccount } from '@src/lib/manufacturing/account'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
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

it('keeps draft specifications when dropping a part into New Manufacturing Job', async () => {
  registry = new Registry()
  const account = createFactoryAccount('test', false, 'Personal')
  vi.spyOn(account, 'catalog').mockResolvedValue({
    materials: ['6061 Aluminum'],
    finishes: ['As machined'],
    addresses: [],
  })
  const submit = vi.spyOn(account, 'submit')
  account.draft.value = {
    fields: { material: '6061 Aluminum', finish: 'As machined', quantity: '7' },
  }
  await registry.configure([
    provide(factoryService, signal({ account, generation: 1 })),
  ])
  render(<GlobalFactoryArea />)
  fireEvent.drop(screen.getByText('Drop a part or assembly here'), {
    dataTransfer: { files: [new File(['part'], 'link.step')] },
  })
  expect(await screen.findByLabelText('Material')).toHaveValue('6061 Aluminum')
  expect(screen.getByLabelText('Finish')).toHaveValue('As machined')
  expect(screen.getByLabelText('Quantity')).toHaveValue(7)
  expect(account.draft.peek().part?.entry).toBe('link.step')
  expect(submit).not.toHaveBeenCalled()
  account.dispose()
})
