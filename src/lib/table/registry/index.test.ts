import { Registry, slot } from 'plankton'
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

it.each([
  {
    file: 'parts/list.CSV',
    binary: false,
    expected: ['editors.code', 'table'],
  },
  { file: 'parts/list.XLSX', binary: true, expected: ['table'] },
])(
  'opens $file in Table with the correct editor representation',
  async ({ file, binary, expected }) => {
    await using registry = new Registry()
    const extension = slot([tables])
    await registry.configure([editorsExtension, executorsExtension, extension])
    const editors = registry.required(editorsService)
    const bytes = binary
      ? new Uint8Array([0xff, 0])
      : new TextEncoder().encode('001,12')
    const editor = requireSuccess(
      editors.openEditor('/project/' + file, { bytes })
    )
    expect(editor.binary?.value).toBe(binary ? bytes : undefined)
    expect(editor.contents.value).toBe(binary ? '' : '001,12')
    expect(editor.readOnly.value).toBe(binary)
    const areas = editors.areaState(presentation(editors, editor))
    const available = () => areas.value.available.map((area) => area.id).sort()
    expect(available()).toEqual(expected)
    const choice = workspaceChoices(registry.get(workspaceDefinitionsFacet), {
      tab: {
        scope: 'project',
        project: { kind: 'local', path: '/project' },
        file,
      },
    })
    expect(choice.workspace?.id).toBe('table.preview')

    await registry.replace(extension, [])
    expect(available()).toEqual(binary ? [] : ['editors.code'])
    await registry.replace(extension, [tables])
    expect(available()).toEqual(expected)
  }
)
