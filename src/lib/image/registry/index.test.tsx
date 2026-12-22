import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry, slot } from 'plankton'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import { refreshEditorSource } from '@src/lib/editors/refreshEditorSource'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import saving from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import images from '@src/lib/image/registry'
import ImageView from '@src/lib/image/ImageView'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const formats = slot(images)
const raster = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0xff])
async function open(registry: Registry, name: string, bytes = raster) {
  const readFile = vi.fn(async () => bytes)
  const writeFile = vi.fn(async () => undefined)
  const files = { ...testFileOperations, readFile, writeFile }
  const projects = createProjectSessionService(files)
  const path = '/parts/' + name
  projects.openProject({
    contents: {
      name: 'parts',
      path: '/parts',
      children: [{ name, path, children: null }],
    },
    metadata: { title: 'parts', readWriteAccess: true },
  })
  await registry.configure([
    editorsExtension,
    saving,
    formats,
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
  const workspace = workspaceChoices(registry.get(workspaceDefinitionsFacet), {
    tab: {
      scope: 'file',
      file: { project: { kind: 'local', path: '/parts' }, path: name },
    },
  }).workspace
  expect(workspace?.id).toBe('image.preview')
  return {
    editor,
    instance,
    editors,
    readFile,
    writeFile,
    save: registry.required(editorSaveService),
  }
}

it.each(['part.PNG', 'part.jpg', 'part.JPEG', 'part.webp', 'part.gif'])(
  'opens %s with the original bytes and no editable Code surface',
  async (name) => {
    await using registry = new Registry()
    const { editor, editors, instance, writeFile, save } = await open(
      registry,
      name
    )
    expect(editor.binary?.value).toEqual(raster)
    expect(editor.readOnly.value).toBe(true)
    expect(
      editors.areaState(instance).value.available.map((area) => area.id)
    ).toEqual(['image'])
    await expect(save.save(editor)).resolves.toBeInstanceOf(Error)
    expect(writeFile).not.toHaveBeenCalled()
  }
)

it('retains binary protection when the Area is withdrawn or a file is renamed', async () => {
  await using registry = new Registry()
  const { editor, editors, instance, save, writeFile } = await open(
    registry,
    'item.png'
  )
  await registry.replace(formats, [])
  expect(editors.areaState(instance).value.available).toHaveLength(0)
  await registry.replace(formats, images)
  expect(editors.areaState(instance).value.selected?.id).toBe('image')
  editors.setSource(editor.id, '/parts/item.txt')
  expect(editor.readOnly.value).toBe(true)
  await expect(save.save(editor)).resolves.toBeInstanceOf(Error)
  expect(writeFile).not.toHaveBeenCalled()
})

it('releases the previous image on storage refresh and the last image on unmount', async () => {
  await using registry = new Registry()
  const { editor, instance, save, readFile } = await open(registry, 'part.png')
  const create = vi
    .fn()
    .mockReturnValueOnce('blob:first')
    .mockReturnValueOnce('blob:next')
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create
      static revokeObjectURL = revoke
    }
  )
  const view = render(<ImageView editor={editor} instance={instance} active />)
  const img = await screen.findByAltText('part.png')
  expect(img).toHaveAttribute('src', 'blob:first')
  expect(readFile).toHaveBeenCalledTimes(1)
  fireEvent.error(img)
  expect(screen.getByRole('alert')).toHaveTextContent('part.png')
  await act(async () =>
    refreshEditorSource(
      editor,
      editor.signal,
      save,
      async () => new Uint8Array([1, 2])
    )
  )
  expect(await screen.findByAltText('part.png')).toHaveAttribute(
    'src',
    'blob:next'
  )
  expect(revoke).toHaveBeenCalledWith('blob:first')
  view.unmount()
  expect(revoke).toHaveBeenCalledWith('blob:next')
})

it('renders SVG source edits as an image without inserting SVG markup into the page', async () => {
  await using registry = new Registry()
  const { editor, instance } = await open(
    registry,
    'drawing.svg',
    new TextEncoder().encode('<svg/>')
  )
  expect(editor.readOnly.value).toBe(false)
  const view = render(<ImageView editor={editor} instance={instance} active />)
  const text = '<svg><title>Revised</title></svg>'
  act(() =>
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: text },
    })
  )
  expect(screen.getByAltText('drawing.svg')).toHaveAttribute(
    'src',
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text)
  )
  expect(view.container.querySelector('svg')).toBeNull()
})

it('ignores late reads after a newer image arrives or the document closes', async () => {
  await using registry = new Registry()
  const { editor, editors, save } = await open(registry, 'photo.jpg')
  const pending = Promise.withResolvers<Uint8Array>()
  const refresh = () =>
    refreshEditorSource(
      editor,
      new AbortController().signal,
      save,
      () => pending.promise
    )
  const first = refresh()
  const latest = new Uint8Array([4, 5])
  await refreshEditorSource(editor, editor.signal, save, async () => latest)
  const second = refresh()
  editors.closeEditor(editor.id)
  pending.resolve(raster)
  await Promise.all([first, second])
  expect(editor.binary?.peek()).toEqual(latest)
})
