import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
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
import images, { formats } from '@src/lib/image/registry'
import ImageView from '@src/lib/image/ImageView'

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const imageExtension = slot(images)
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
    imageExtension,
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

it('opens a byte-backed document without a viewer and matches a later Area by media type', async () => {
  await using registry = new Registry()
  await registry.configure([editorsExtension, imageExtension])
  await registry.replace(imageExtension, formats)
  const editors = registry.required(editorsService)
  const editor = requireSuccess(
    editors.openEditor('sample.PNG', { bytes: raster })
  )
  const instance = presentation(editors, editor)
  const state = editors.areaState(instance)
  expect(editor.binary?.value).toEqual(raster)
  expect(editor.classification.value).toEqual({ mediaType: 'image/png' })
  expect(state.value.available).toHaveLength(0)
  await registry.replace(imageExtension, images)
  expect(state.value.selected?.id).toBe('image')
  editors.setSource(editor.id, 'renamed.svg')
  expect(state.value.available.map((area) => area.id)).toEqual(['image'])
  expect(editor.classification.value?.mediaType).toBe('image/png')
})

it('retains binary protection when the Area is withdrawn or a file is renamed', async () => {
  await using registry = new Registry()
  const { editor, editors, instance, save, writeFile } = await open(
    registry,
    'item.png'
  )
  await registry.replace(imageExtension, [])
  expect(editors.areaState(instance).value.available).toHaveLength(0)
  await registry.replace(imageExtension, images)
  expect(editors.areaState(instance).value.selected?.id).toBe('image')
  editors.setSource(editor.id, '/parts/item.txt')
  expect(editor.readOnly.value).toBe(true)
  await expect(save.save(editor)).resolves.toBeInstanceOf(Error)
  expect(writeFile).not.toHaveBeenCalled()
})

it('releases the previous image on storage refresh and the last image on unmount', async () => {
  await using registry = new Registry()
  const png = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64'
    )
  )
  const { editor, instance, save, readFile } = await open(
    registry,
    'part.png',
    png
  )
  const reports = () =>
    registry
      .get(diagnosticSources)
      .flatMap((source) =>
        source.kind === 'binary' ? source.read(instance) : []
      )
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
  expect(reports()).toEqual([])
  fireEvent.error(img)
  expect(reports()).toMatchObject([
    {
      path: '/parts/part.png',
      severity: 'error',
      message: expect.stringContaining('decode'),
    },
  ])
  expect(screen.getByRole('alert')).toHaveTextContent('part.png')
  await act(async () =>
    refreshEditorSource(editor, editor.signal, save, async () => png.slice())
  )
  expect(await screen.findByAltText('part.png')).toHaveAttribute(
    'src',
    'blob:next'
  )
  expect(reports()).toEqual([])
  expect(revoke).toHaveBeenCalledWith('blob:first')
  view.unmount()
  expect(revoke).toHaveBeenCalledWith('blob:next')
})

it('reports SVG source errors without a mounted image and isolates decoder failures by revision', async () => {
  await using registry = new Registry()
  const { editor, instance } = await open(
    registry,
    'drawing.svg',
    new TextEncoder().encode('<html/>')
  )
  const reports = () =>
    registry
      .get(diagnosticSources)
      .flatMap((source) =>
        source.kind === 'execution' ? source.read(instance) : []
      )
  const edit = (insert: string) =>
    act(() =>
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert },
      })
    )
  expect(reports()).toMatchObject([
    { from: 1, to: 5, message: expect.stringContaining('root element') },
  ])
  edit('<svg/>')
  expect(reports()).toMatchObject([
    { from: 1, to: 4, message: expect.stringContaining('namespace') },
  ])
  edit('')
  expect(reports()).toMatchObject([{ from: 0, to: 0, severity: 'error' }])
  const valid = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  edit(valid)
  expect(reports()).toEqual([])
  render(<ImageView editor={editor} instance={instance} active />)
  fireEvent.error(screen.getByAltText('drawing.svg'))
  expect(reports()).toMatchObject([
    { from: 1, to: 4, message: expect.stringContaining('decode') },
  ])
  edit(valid + '\n')
  expect(reports()).toEqual([])
  edit('<svg>')
  fireEvent.error(screen.getByAltText('drawing.svg'))
  expect(reports()).toHaveLength(1)
  expect(reports()[0].message).toContain('unclosed')
})

it('renders SVG source edits as an image without inserting SVG markup into the page', async () => {
  await using registry = new Registry()
  const { editor, instance, editors } = await open(
    registry,
    'drawing.svg',
    new TextEncoder().encode('<svg/>')
  )
  expect(editor.readOnly.value).toBe(false)
  expect(
    editors.areaState(instance).value.available.map((area) => area.id)
  ).toEqual(['image', 'editors.code'])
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
