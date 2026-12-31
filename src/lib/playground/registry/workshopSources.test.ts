import { signal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { FileStat } from '@src/lib/fileSystem/fileOperations'
import { watchWorkshopSources } from '@src/lib/playground/registry/workshopSources'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))
vi.mock('@src/lib/desktop', () => ({ isPathNotFoundError: () => false }))

const root = '/design'
const src = '/design/main.kcl'
const part = '/design/parts/handle.kcl'
const asset = '/design/shape.STEP'
const bytes = (text: string) => new TextEncoder().encode(text)

function setup() {
  vi.useFakeTimers()
  const watchFileOn = vi.fn<NonNullable<Window['electron']>['watchFileOn']>()
  const watchFileOff = vi.fn()
  vi.stubGlobal('electron', { watchFileOn, watchFileOff })
  const readDirectory = vi.fn(async (path: string) =>
    path === root
      ? [
          'main.kcl',
          'parts',
          'shape.STEP',
          'notes.txt',
          'README.md',
          'link.kcl',
          '.zoo',
        ]
      : ['handle.kcl']
  )
  const links = new Set(['/design/link.kcl'])
  const stat = vi.fn(
    async (path: string): Promise<FileStat> => ({
      kind:
        path === root || path === '/design/parts'
          ? 'directory'
          : links.has(path)
            ? 'symlink'
            : 'file',
      size: 0,
      device: 0,
      inode: 0,
      accessedAt: 0,
      modifiedAt: 0,
      changedAt: 0,
      createdAt: 0,
    })
  )
  const readFile = vi.fn(
    async (path: string): Promise<Uint8Array> =>
      path === asset ? new Uint8Array([255, 0, 2]) : bytes('disk ' + path)
  )
  const projects = createProjectSessionService({ readFile, writeFile: vi.fn() })
  const owner = projects.openProject({
    contents: { name: 'design', path: root, children: [] },
    metadata: { title: 'Design', readWriteAccess: true },
  })
  const release = projects.retain(owner)
  const play = projects.openProject({
    contents: { name: 'Play', path: '/play', children: [] },
    metadata: { title: 'Play', readWriteAccess: true },
  })
  const list = signal<Editor[]>([])
  const state = signal({ dirty: true, saving: false })
  const addDocument = (path: string) => {
    const backing = createEditorDocument('draft ' + path)
    onTestFinished(() => backing.dispose())
    const editor: Editor = {
      ...backing.document,
      id: Symbol(),
      src: signal(path),
      classification: signal({ languageId: 'kcl' }),
      readOnly: signal(false),
    }
    list.value = [...list.peek(), editor]
    return editor
  }
  const changed = vi.fn()
  const watcher = watchWorkshopSources(
    {
      root,
      src,
      extensions: ['kcl', '.step', 'md'],
      files: { stat, readFile, readDirectory },
      editors: {
        editors: list,
        openingFor: (editor) =>
          editor.src.peek()?.startsWith('/play/') ? play : owner,
      },
      save: { state: () => state },
    },
    changed
  )
  onTestFinished(() => {
    watcher.dispose()
    if (!(release instanceof Error)) release()
    projects.closeProject()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  const [path, key, notify, options] = watchFileOn.mock.calls[0]
  const capture = () => watcher.capture(new AbortController().signal)
  return {
    watcher,
    capture,
    notify,
    changed,
    addDocument,
    list,
    state,
    projects,
    owner,
    play,
    links,
    readFile,
    readDirectory,
    stat,
    path,
    key,
    options,
    watchFileOff,
  }
}

it('captures only visible regular model inputs without changing the selected or retained project', async () => {
  const {
    capture,
    projects,
    owner,
    play,
    readFile,
    readDirectory,
    stat,
    changed,
  } = setup()
  const snapshot = await capture()
  expect(snapshot.src).toBe(src)
  expect(snapshot.files).toEqual(
    new Map([
      [src, bytes('disk ' + src)],
      [part, bytes('disk ' + part)],
      [asset, new Uint8Array([255, 0, 2])],
    ])
  )
  expect(readFile).toHaveBeenCalledTimes(3)
  expect(readDirectory.mock.calls).toEqual([[root], ['/design/parts']])
  expect(stat).toHaveBeenCalledWith('/design/link.kcl', {
    followSymlinks: false,
  })
  expect(projects.currentSession.peek()).toBe(play)
  expect(owner.project.peek().contents.children).toEqual([])
  await capture()
  vi.runAllTimers()
  expect(changed).not.toHaveBeenCalled()
})

it('uses working text for the entry and imports, then follows disk after a save', async () => {
  const { capture, addDocument, state, changed, list } = setup()
  addDocument('/play/main.kcl')
  vi.runAllTimers()
  expect(changed).not.toHaveBeenCalled()
  const main = addDocument(src)
  addDocument(part)
  main.dispatch({ changes: { from: 0, insert: 'new ' } })
  const working = await capture()
  expect(working.files.get(src)).toEqual(bytes('new draft ' + src))
  expect(working.files.get(part)).toEqual(bytes('draft ' + part))
  expect(working.files.has('/play/main.kcl')).toBe(false)
  vi.runAllTimers()
  expect(changed).toHaveBeenCalledOnce()
  main.dispatch({ changes: { from: 0, insert: 'updated ' } })
  vi.runAllTimers()
  expect(changed).toHaveBeenCalledTimes(2)
  state.value = { dirty: false, saving: false }
  vi.runAllTimers()
  expect(changed).toHaveBeenCalledTimes(3)
  const saved = await capture()
  expect(saved.files.get(src)).toEqual(bytes('disk ' + src))
  expect(saved.files.get(part)).toEqual(bytes('disk ' + part))
  list.value = []
  vi.runAllTimers()
  expect(changed).toHaveBeenCalledTimes(3)
})

it('debounces model writes, ignores unrelated changes and releases the watcher once', async () => {
  const {
    watcher,
    notify,
    changed,
    path,
    key,
    options,
    watchFileOff,
    capture,
    addDocument,
  } = setup()
  expect(path).toBe(root)
  expect(options).toEqual({ depth: Infinity })
  notify('change', '/design/.zoo/tool.kcl')
  notify('add', '/design/notes.txt')
  notify('change', '/design/README.md')
  notify('change', '/elsewhere/part.kcl')
  vi.runAllTimers()
  expect(changed).not.toHaveBeenCalled()
  notify('change', src)
  notify('add', part)
  notify('unlink', asset)
  expect(changed).not.toHaveBeenCalled()
  vi.runAllTimers()
  expect(changed).toHaveBeenCalledOnce()
  notify('change', asset)
  watcher.dispose()
  watcher.dispose()
  notify('change', src)
  addDocument(part)
  vi.runAllTimers()
  expect(changed).toHaveBeenCalledOnce()
  expect(watchFileOff).toHaveBeenCalledExactlyOnceWith(root, key)
  await expect(capture()).rejects.toMatchObject({ name: 'AbortError' })
})

it('rejects a symlink entry before reading any file contents', async () => {
  const { capture, links, readFile } = setup()
  links.add(src)
  await expect(capture()).rejects.toThrow(/entrypoint/)
  expect(readFile).not.toHaveBeenCalled()
})

it('cancels an in-flight entrypoint read without continuing into its imports', async () => {
  const { watcher, readFile } = setup()
  const controller = new AbortController()
  readFile.mockImplementationOnce(async () => {
    controller.abort()
    return bytes('cancelled')
  })
  await expect(watcher.capture(controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(readFile).toHaveBeenCalledOnce()
})
