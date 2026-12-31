import { act, fireEvent, render } from '@testing-library/react'
import { Registry } from 'plankton'
import { beforeAll, expect, it, vi } from 'vitest'
import { EditorArea } from '@src/lib/editors/EditorArea'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { readCsv } from '@src/lib/table/csv'
import { csvPreview } from '@src/lib/table/executor'
import tables from '@src/lib/table/registry'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

it('keeps the selection on CSV edits and stops parsing after the last pane unmounts', async () => {
  using parse = vi
    .spyOn(csvPreview, 'execute')
    .mockImplementation((text) => Promise.resolve(readCsv(text)))
  await using registry = new Registry()
  await registry.configure([editorsExtension, executorsExtension, tables])
  const editors = registry.required(editorsService)
  const editor = requireSuccess(
    editors.openEditor('/parts.csv', 'a,b,c\nd,e,f')
  )
  const instance = requireSuccess(editors.createAreaGroup(editor, 'table'))
  const pane = render(<EditorArea editors={editors} instance={instance} />)
  const edit = (insert: string) =>
    act(async () => {
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert },
      })
    })

  const grid = await pane.findByRole('grid')
  fireEvent.keyDown(grid, { key: 'End', ctrlKey: true })
  fireEvent.keyDown(grid, { key: 'ArrowLeft', shiftKey: true })
  await edit('a,b,c\nd,e,f\ng,h,i')
  expect(pane.getByRole('grid')).toBe(grid)
  expect(pane.getByText('C2:B2')).toBeVisible()
  await edit('a,b')
  expect(pane.getByText('B1')).toBeVisible()

  pane.unmount()
  parse.mockClear()
  await edit('a,b,c')
  expect(parse).not.toHaveBeenCalled()
})
