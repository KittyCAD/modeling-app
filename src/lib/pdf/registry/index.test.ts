import { beforeAll, expect, it } from 'vitest'
import { provide, Registry, slot } from 'plankton'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import pdfs from '@src/lib/pdf/registry'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import saving from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { vi } from 'vitest'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

it.each(['drawing.pdf', 'DRAWING.PDF'])(
  'opens nested %s as a read-only PDF without decoding or saving its bytes as text',
  async (name) => {
    await using registry = new Registry()
    const bytes = new Uint8Array(2 * 1024 * 1024).fill(0xff)
    const readFile = vi.fn(async () => bytes)
    const writeFile = vi.fn(async () => undefined)
    const files = { ...testFileOperations, readFile, writeFile }
    const projects = createProjectSessionService(files)
    const path = '/parts/drawings/' + name
    projects.openProject({
      contents: {
        name: 'parts',
        path: '/parts',
        children: [
          {
            name: 'drawings',
            path: '/parts/drawings',
            children: [{ name, path, children: null }],
          },
        ],
      },
      metadata: { title: 'parts', readWriteAccess: true },
    })
    const extension = slot(pdfs)
    await registry.configure([
      editorsExtension,
      saving,
      extension,
      provide(fileOperationsService, files),
    ])
    const editors = registry.required(editorsService)
    const editor = requireSuccess(
      await loadProjectEditor(
        path,
        editors,
        () => projects,
        () => files
      )
    )
    const instance = presentation(editors, editor)
    expect(editor.binary?.value).toBe(bytes)
    expect(editor.readOnly.value).toBe(true)
    expect(editors.areaState(instance).value.selected?.id).toBe('pdf')
    expect(
      editors.areaState(instance).value.available.map((area) => area.id)
    ).toEqual(['pdf'])
    const choice = workspaceChoices(registry.get(workspaceDefinitionsFacet), {
      tab: {
        scope: 'project',
        project: { kind: 'local', path: '/parts' },
        file: 'drawings/' + name,
      },
    })
    expect(choice.workspace?.id).toBe('pdf.preview')
    editor.dispatch({ changes: { from: 0, insert: 'not a PDF' } })
    expect(editor.contents.value).toBe('')
    await registry.replace(extension, [])
    expect(editors.areaState(instance).value.available).toHaveLength(0)
    editors.setSource(editor.id, '/parts/renamed.txt')
    expect(editor.readOnly.value).toBe(true)
    await expect(
      registry.required(editorSaveService).save(editor)
    ).resolves.toBeInstanceOf(Error)
    expect(writeFile).not.toHaveBeenCalled()
    expect(editor.binary?.value).toBe(bytes)
    await registry.replace(extension, pdfs)
    expect(editors.areaState(instance).value.selected?.id).toBe('pdf')
  }
)
