import { Registry, slot } from 'plankton'
import { beforeAll, expect, it } from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import executorsExtension from '@src/lib/executors/registry'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import pdfs from '@src/lib/pdf/registry'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import {
  createKeymapTree,
  keymapFacet,
  matchKeymapKeystrokes,
  resolveKeymapItems,
} from '@src/registry/contracts/keymap'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

it.each([
  [
    'drawings/spacer.pdf',
    new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF'
    ),
  ],
  ['drawings/PLAN.PDF', new Uint8Array(2 * 1024 * 1024).fill(0xff)],
] as const)('opens %s in the read-only PDF workspace', async (file, bytes) => {
  await using registry = new Registry()
  const extension = slot([pdfs])
  await registry.configure([editorsExtension, executorsExtension, extension])
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.openEditor('/parts/' + file, { bytes }))
  const areas = editors.areaState(presentation(editors, editor))
  expect(editor.binary?.value).toBe(bytes)
  expect(editor.contents.value).toBe('')
  expect(editor.readOnly.value).toBe(true)
  expect(areas.value.available.map((area) => area.id)).toEqual(['pdf'])
  const choice = workspaceChoices(registry.get(workspaceDefinitionsFacet), {
    tab: {
      scope: 'project',
      project: { kind: 'local', path: '/parts' },
      file,
    },
  })
  expect(choice.workspace?.id).toBe('pdf.preview')

  await registry.replace(extension, [])
  expect(areas.value.available).toHaveLength(0)
  await registry.replace(extension, [pdfs])
  expect(areas.value.selected?.id).toBe('pdf')
})

it('scopes page keys to the PDF and respects a remapped shortcut', async () => {
  await using registry = new Registry()
  await registry.configure([pdfs])
  const when = ['pdf.focused']
  const defaults = registry.get(keymapFacet)
  expect(matchKeymapKeystrokes(defaults, [], ['pagedown'])).toEqual({
    type: 'none',
  })
  expect(matchKeymapKeystrokes(defaults, when, ['pagedown'])).toMatchObject({
    item: { command: 'pdf.nextPage' },
  })
  const remapped = createKeymapTree(
    resolveKeymapItems(defaults.items, {
      version: 2,
      bindings: [{ command: 'pdf.nextPage', keystrokes: ['n'], when }],
    })
  )
  expect(matchKeymapKeystrokes(remapped, when, ['pagedown'])).toEqual({
    type: 'none',
  })
  expect(matchKeymapKeystrokes(remapped, when, ['n'])).toMatchObject({
    item: { command: 'pdf.nextPage' },
  })
})
