import { Registry } from 'plankton'
import { beforeAll, expect, it } from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import tables from '@src/lib/table/registry'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

it('opens CSV in Table and keeps the text editor available', async () => {
  await using registry = new Registry()
  await registry.configure([editorsExtension, executorsExtension, tables])
  const editors = registry.required(editorsService)
  const file = 'parts/list.CSV'
  const bytes = new TextEncoder().encode('001,12')
  const editor = requireSuccess(
    editors.openEditor('/project/' + file, { bytes })
  )
  expect(editor.contents.value).toBe('001,12')
  expect(editor.readOnly.value).toBe(false)
  const areas = editors.areaState(presentation(editors, editor))
  expect(areas.value.available.map((area) => area.id).sort()).toEqual([
    'editors.code',
    'table',
  ])
  const choice = workspaceChoices(registry.get(workspaceDefinitionsFacet), {
    tab: {
      scope: 'project',
      project: { kind: 'local', path: '/project' },
      file,
    },
  })
  expect(choice.workspace?.id).toBe('table.preview')
})
