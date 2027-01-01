import { provide, Registry } from 'plankton'
import { expect, it, vi, onTestFinished } from 'vitest'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { requireSuccess } from '@src/lib/editors/testViews'
import saveExtension from '@src/lib/save/registry'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import nodefs from '@src/lib/fs-zds/nodefs'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import {
  createProjectHistory,
  projectHistoryService,
} from '@src/lib/projectSession/next/history'
import { createProjectOperations } from '@src/lib/projectSession/projectOperations'
import { undoableProjectEdits } from '@src/lib/projectSession/projectEdits'

async function fixture() {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const fs = createMemoryFileSystem(nodefs.impl)
  const root = fs.resolve('/projects/demo')
  const path = (name: string) => fs.join(root, name)
  const main = path('main.kcl'),
    part = path('part.kcl'),
    extra = path('new.kcl')
  const put = (path: string, text: string) =>
    fs.writeFile(path, new TextEncoder().encode(text))
  await fs.mkdir(root, { recursive: true })
  await put(main, 'a')
  await put(part, 'b')
  const scheduler = createFileOperationsScheduler(fs)
  const files = scheduler.operations
  const projects = createProjectSessionService(files)
  const opening = projects.openProject({
    contents: { name: 'demo', path: root, children: [] },
    metadata: { title: 'demo', readWriteAccess: true },
  })
  const history = createProjectHistory(opening.signal)
  const registry = new Registry()
  await registry.configure([
    provide(projectSessionService, projects),
    provide(projectHistoryService, { forSession: () => history }),
    editorsExtension,
    saveExtension,
  ])
  const editors = registry.required(editorsService)
  const saving = registry.required(editorSaveService)
  const open = (path: string, text: string) =>
    requireSuccess(editors.openEditor(path, text, opening))
  const a = open(main, 'a')
  const ops = createProjectOperations({ operations: files, wasm: vi.fn() })
  const refresh = vi.fn(async () => {})
  const edits = undoableProjectEdits({
    opening,
    history,
    files,
    operations: ops,
    editors,
    saving,
    refresh,
  })
  onTestFinished(async () => {
    projects.closeProject()
    await registry.dispose()
    await scheduler.dispose()
    vi.restoreAllMocks()
  })
  let group = edits.beginGroup()
  async function send(outputs: Record<string, string>, deleted: string[] = []) {
    await group.applyEdits(root, [
      ...Object.entries(outputs).map(([file, contents]) => ({
        path: path(file),
        contents,
      })),
      ...deleted.map((file) => ({ path: path(file), contents: null })),
    ])
  }
  function finish() {
    group.finish()
    group = edits.beginGroup()
  }
  const state = () =>
    Promise.all(
      [main, part, extra].map(async (path) =>
        (await files.exists(path))
          ? new TextDecoder().decode(await files.readFile(path))
          : null
      )
    )
  return {
    edits,
    root,
    a,
    open,
    main,
    part,
    extra,
    history,
    editors,
    projects,
    send,
    finish,

    put,
    state,
    ops,
    refresh,
    saving,
  }
}

it('cycles streamed multi-file groups and manual edits in project order across two open editors', async () => {
  const { a, open, part, history, send, finish, state, put, main, saving } =
    await fixture()
  const b = open(part, 'b')
  a.dispatch({ changes: { from: 1, insert: '!' } })
  await put(main, 'a!')
  saving.adopt(a, 'a!')
  await send({ 'main.kcl': 'intermediate' })
  await send({ 'main.kcl': 'ABC', 'part.kcl': 'B' })
  finish()
  expect(await state()).toEqual(['ABC', 'B', null])
  expect(a.undo()).toBe(false)
  expect(b.undo()).toBe(false)
  b.dispatch({ changes: { from: 1, insert: '!' } })
  expect(await history.run('undo')).toBe(true)
  expect(b.contents.peek()).toBe('B')
  for (let n = 0; n < 2; n++) {
    expect(await history.run('undo')).toBe(true)
    expect(await state()).toEqual(['a!', 'b', null])
    expect([a.contents.peek(), b.contents.peek()]).toEqual(['a!', 'b'])
    expect(await history.run('undo')).toBe(true)
    expect(a.contents.peek()).toBe('a')
    expect(await history.run('redo')).toBe(true)
    expect(await history.run('redo')).toBe(true)
    expect(await state()).toEqual(['ABC', 'B', null])
    expect([a.contents.peek(), b.contents.peek()]).toEqual(['ABC', 'B'])
  }
  expect(await history.run('redo')).toBe(true)
  expect(b.contents.peek()).toBe('B!')
})

it('restores deleted imports and removes created files after switching editors, then drops redo on a manual branch', async () => {
  const { a, editors, open, main, history, send, finish, state, extra } =
    await fixture()
  await send({ 'main.kcl': 'A', 'new.kcl': 'c' }, ['part.kcl'])
  finish()
  expect(await state()).toEqual(['A', null, 'c'])
  editors.closeEditor(a.id)
  const c = open(extra, 'c')
  expect(await history.run('undo')).toBe(true)
  expect(c.signal.aborted).toBe(true)
  expect(await state()).toEqual(['a', 'b', null])
  expect(await history.run('redo')).toBe(true)
  expect(await state()).toEqual(['A', null, 'c'])
  expect(await history.run('undo')).toBe(true)
  open(main, 'a').dispatch({ changes: { from: 1, insert: '!' } })
  expect(history.canRedo.peek()).toBe(false)
})

it('refuses a conflicting sibling before writing and retries the same group after repair', async () => {
  const { part, history, send, finish, state, put, ops } = await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })
  finish()
  await put(part, 'outside')
  const apply = vi.spyOn(ops, 'applyEdits')
  await expect(history.run('undo')).rejects.toThrow('part.kcl')
  expect(apply).not.toHaveBeenCalled()
  expect(await state()).toEqual(['A', 'outside', null])
  await put(part, 'B')
  expect(await history.run('undo')).toBe(true)
  expect(await state()).toEqual(['a', 'b', null])
})

it('rolls back a failed second write without publishing the first file and leaves Undo available', async () => {
  const { a, main, history, send, finish, state, put, ops } = await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })
  finish()
  vi.spyOn(ops, 'applyEdits').mockImplementationOnce(async () => {
    await put(main, 'a')
    return Promise.reject(new Error('second write failed'))
  })
  await expect(history.run('undo')).rejects.toThrow('second write failed')
  expect(await state()).toEqual(['A', 'B', null])
  expect(a.contents.peek()).toBe('A')
  expect(history.canRedo.peek()).toBe(false)
  expect(await history.run('undo')).toBe(true)
  expect(await state()).toEqual(['a', 'b', null])
})

it('keeps typing during replay and rolls the files back', async () => {
  const { a, history, send, finish, state, ops } = await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })
  finish()
  const write = ops.applyEdits
  vi.spyOn(ops, 'applyEdits').mockImplementationOnce(async (...args) => {
    await write(...args)
    a.dispatch({ changes: { from: 1, insert: '!' } })
  })
  await expect(history.run('undo')).rejects.toThrow('open file changed')
  expect(await state()).toEqual(['A', 'B', null])
  expect(a.contents.peek()).toBe('A!')
  expect(await history.run('undo')).toBe(true)
  expect(a.contents.peek()).toBe('A')
  expect(await history.run('undo')).toBe(true)
})

it('replays manual typing in a created file after undoing and redoing its creation', async () => {
  const { send, finish, open, extra, history, editors } = await fixture()
  await send({ 'new.kcl': 'c' })
  finish()
  const c = open(extra, 'c')
  c.dispatch({ changes: { from: 1, insert: '!' } })
  expect(await history.run('undo')).toBe(true)
  expect(await history.run('undo')).toBe(true)
  expect(c.signal.aborted).toBe(true)
  expect(await history.run('redo')).toBe(true)
  expect(await history.run('redo')).toBe(true)
  expect(
    editors.editors
      .peek()
      .find((item) => item.src.peek() === extra)
      ?.contents.peek()
  ).toBe('c!')
})

it('restores manual history in a deleted file even when its streamed patch has stale contents', async () => {
  const { send, finish, open, part, history, editors, put, saving, state } =
    await fixture()
  const b = open(part, 'b')
  b.dispatch({ changes: { from: 1, insert: '!' } })
  await put(part, 'b!')
  saving.adopt(b, 'b!')
  await send({}, ['part.kcl'])
  await send({ 'main.kcl': 'A' })
  finish()
  expect(b.signal.aborted).toBe(true)
  expect(await history.run('undo')).toBe(true)
  const restored = editors.editors
    .peek()
    .find((item) => item.src.peek() === part)
  expect(await state()).toEqual(['a', 'b!', null])
  expect(restored?.contents.peek()).toBe('b!')
  expect(await history.run('undo')).toBe(true)
  expect(restored?.contents.peek()).toBe('b')
  expect(await history.run('redo')).toBe(true)
  expect(await history.run('redo')).toBe(true)
  expect(restored?.signal.aborted).toBe(true)
  expect(await state()).toEqual(['A', null, null])
})

it('cycles two multi-file groups in order including changes to unopened imports', async () => {
  const { send, finish, history, state } = await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })
  finish()
  await send({ 'main.kcl': 'AA', 'part.kcl': 'BB' })
  finish()
  for (let n = 0; n < 2; n++) {
    for (const [direction, main, part] of [
      ['undo', 'A', 'B'],
      ['undo', 'a', 'b'],
      ['redo', 'A', 'B'],
      ['redo', 'AA', 'BB'],
    ] as const) {
      expect(await history.run(direction)).toBe(true)
      expect(await state()).toEqual([main, part, null])
    }
  }
})

it('rejects recreating a deleted path over a replacement without changing its siblings', async () => {
  const { send, finish, history, part, put, state } = await fixture()
  await send({ 'main.kcl': 'A' }, ['part.kcl'])
  finish()
  await put(part, 'replacement')
  await expect(history.run('undo')).rejects.toThrow('part.kcl')
  expect(await state()).toEqual(['A', 'replacement', null])
})

it('retires the whole group when its project closes', async () => {
  const { send, finish, history, projects, state } = await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })
  finish()
  projects.closeProject()
  expect(await history.run('undo')).toBe(false)
  expect(await state()).toEqual(['A', 'B', null])
})

it('keeps typing ahead of a multi-file reply when the stream finishes after the writes', async () => {
  const { a, send, finish, history, state } = await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })

  expect(history.canUndo.peek()).toBe(false)
  a.dispatch({ changes: { from: 1, insert: '!' } })
  finish()
  expect(await history.run('undo')).toBe(true)
  expect(a.contents.peek()).toBe('A')
  expect(await history.run('undo')).toBe(true)
  expect(await state()).toEqual(['a', 'b', null])
  expect(await history.run('redo')).toBe(true)
  expect(await history.run('redo')).toBe(true)
  expect(a.contents.peek()).toBe('A!')
})

it('does not move a project action onto a reopened document with different contents', async () => {
  const { a, send, finish, history, open, main, editors, state } =
    await fixture()
  await send({ 'main.kcl': 'A', 'part.kcl': 'B' })
  finish()
  editors.closeEditor(a.id)
  const newer = open(main, 'replacement')
  await expect(history.run('undo')).rejects.toThrow('open file changed')
  expect(newer.contents.peek()).toBe('replacement')
  expect(await state()).toEqual(['A', 'B', null])
})

it('retains a restored import when the project refresh fails after replay', async () => {
  const { send, finish, history, refresh, state } = await fixture()
  await send({ 'main.kcl': 'A' }, ['part.kcl'])
  finish()
  refresh.mockRejectedValueOnce(new Error('refresh failed'))
  expect(await history.run('undo')).toBe(true)
  expect(await state()).toEqual(['a', 'b', null])
  expect(await history.run('redo')).toBe(true)
  expect(await state()).toEqual(['A', null, null])
})

it('preserves local undo and redo in a focused import across a later project group', async () => {
  const { open, part, history, send, finish, put, saving, state } =
    await fixture()
  const b = open(part, 'b')
  b.dispatch({ changes: { from: 1, insert: '!' } })
  expect(b.undo()).toBe(true)
  expect(b.contents.peek()).toBe('b')
  expect(b.redo()).toBe(true)
  await put(part, 'b!')
  saving.adopt(b, 'b!')
  await send({ 'part.kcl': 'B', 'main.kcl': 'A' })
  finish()
  expect(await state()).toEqual(['A', 'B', null])
  expect(await history.run('undo')).toBe(true)
  expect(await state()).toEqual(['a', 'b!', null])
  expect(await history.run('undo')).toBe(true)
  expect(b.contents.peek()).toBe('b')
  expect(await history.run('redo')).toBe(true)
  expect(b.contents.peek()).toBe('b!')
  expect(await history.run('redo')).toBe(true)
  expect(await state()).toEqual(['A', 'B', null])
})

it('undoes only successful batches and rejects writes after the group closes', async () => {
  const { root, edits, ops, main, part, state, history } = await fixture()
  const group = edits.beginGroup()
  await group.applyEdits(root, [{ path: part, contents: 'new' }])
  vi.spyOn(ops, 'applyEdits').mockRejectedValueOnce(new Error('write failed'))
  await expect(
    group.applyEdits(root, [{ path: main, contents: 'lost' }])
  ).rejects.toThrow('write failed')
  group.finish()
  group.finish()
  await expect(group.applyEdits(root, [])).rejects.toThrow('finished')
  expect(await history.run('undo')).toBe(true)
  expect(await state()).toEqual(['a', 'b', null])
  expect(await history.run('redo')).toBe(true)
  expect(await state()).toEqual(['a', 'new', null])
})

it.each([1, 2, 3])(
  'restores the last accepted batch after interruption at write %i',
  async (stop) => {
    const { edits, root, a, part, main, extra, state, history } =
      await fixture()
    const group = edits.beginGroup()
    await group.applyEdits(root, [{ path: part, contents: 'accepted' }])
    await expect(
      group.applyEdits(
        root,
        [
          { path: part, contents: 'interrupted' },
          { path: extra, contents: 'new' },
          { path: main, contents: 'changed' },
        ],
        ({ written }) => {
          if (written === stop) throw new Error('interrupted')
        }
      )
    ).rejects.toThrow('interrupted')
    group.finish()
    expect(await state()).toEqual(['a', 'accepted', null])
    expect(a.contents.peek()).toBe('a')
    expect(await history.run('undo')).toBe(true)
    expect(await state()).toEqual(['a', 'b', null])
    expect(await history.run('redo')).toBe(true)
    expect(await state()).toEqual(['a', 'accepted', null])
  }
)

it('keeps an external replacement when a live batch fails partway through', async () => {
  const { send, state, put, part, main, ops } = await fixture()
  vi.spyOn(ops, 'applyEdits').mockImplementationOnce(async () => {
    await put(main, 'changed')
    await put(part, 'external replacement')
    throw new Error('interrupted')
  })
  await expect(
    send({ 'main.kcl': 'changed', 'part.kcl': 'updated' })
  ).rejects.toBeInstanceOf(AggregateError)
  expect(await state()).toEqual(['a', 'external replacement', null])
})
