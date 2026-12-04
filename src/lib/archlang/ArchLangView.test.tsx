import '@src/lib/projectSession/next/testFeature'
import { EditorView } from '@src/lib/editors/EditorView'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { executorsService } from '@src/lib/executors/registry/contract'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import archLangExtension from '@src/lib/archlang/registry'
import { Registry } from 'plankton'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@src/lib/paths', () => ({ PATHS: { INDEX: '/' } }))

const studio = `plan "Studio" {
  units mm
  room id=studio at (0,0) size 4000x3000 label "Studio" uses bedroom
  walls from rooms exterior 200 partition 100
  door on studio.bottom at center width 900 swing into studio
}`

let registry: Registry

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

beforeEach(async () => {
  registry = new Registry()
  await registry.configure([
    editorsExtension,
    executorsExtension,
    archLangExtension,
  ])
})

afterEach(async () => {
  cleanup()
  await registry.dispose()
})

it('opens ArchLang files in Plan and shares current results with Facts and Checks', async () => {
  const editors = registry.required(editorsService)
  const executors = registry.required(executorsService)
  const editor = requireSuccess(editors.openEditor('/studio.ARCH', studio))
  const view = requireSuccess(editors.createView(editor))
  expect(editor.classification.value?.languageId).toBe('archlang')
  expect(
    editors.viewState(view).value.available.map(({ label }) => label)
  ).toEqual(['Plan', '3D', 'Facts', 'Checks', 'Code'])

  render(<EditorView instance={view} editors={editors} />)
  expect(await screen.findByRole('img', { name: /Studio/ })).toBeVisible()

  await act(() => editors.setView(view.id, 'archlang.facts'))
  const facts = await screen.findByRole('region', { name: 'Plan facts' })
  expect(within(facts).getByText('Total floor area: 12 m²')).toBeVisible()

  await act(() => editors.setView(view.id, 'archlang.checks'))
  expect(
    await screen.findByText('Bedroom "Studio" has no window.')
  ).toBeVisible()

  await act(async () => {
    editor.dispatch({
      changes: { from: 0, to: studio.length, insert: 'plan {' },
    })
  })
  expect(await screen.findByText(/expected.*string/i)).toBeVisible()

  await act(() => editors.closeEditor(editor.id))
  expect(executors.executors.value).toHaveLength(0)
})

it('keeps ArchLang views out of other file formats', () => {
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.openEditor('/notes.txt', studio))
  const view = requireSuccess(editors.createView(editor))
  expect(
    editors.viewState(view).value.available.map(({ label }) => label)
  ).toEqual(['Code'])
})
