import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createProjectSources } from '@src/lib/projectSession/next/sources'
import { watchLocalFiles } from '@src/lib/projectSession/next/watchLocalFiles'

vi.mock('@src/lib/fs-zds', async () => ({
  default: (await import('node:path')).posix,
}))

function setup() {
  const read = vi.fn(async () => new TextEncoder().encode('new'))
  const projects = createProjectSessionService({
    readFile: read,
    writeFile: vi.fn(),
  })
  const session = projects.openProject({
    contents: {
      name: 'project',
      path: '/project',
      children: [
        { name: 'part.step', path: '/project/part.step', children: null },
        { name: 'main.kcl', path: '/project/main.kcl', children: null },
      ],
    },
    metadata: { title: 'project', readWriteAccess: true },
  })
  const backing = createEditorDocument('previous')
  const editor: Editor = {
    ...backing.document,
    get state() {
      return backing.document.state
    },
    id: Symbol(),
    src: signal('/project/main.kcl'),
    classification: signal({ languageId: 'kcl' }),
    readOnly: signal(false),
  }
  const state = signal({ dirty: false, saving: false })
  const adopt = vi.fn(() => undefined)
  const reloadSettings = vi.fn()
  const watchFileOff = vi.fn()
  const watchFileOn = vi.fn<NonNullable<Window['electron']>['watchFileOn']>()
  const dispose = watchLocalFiles(
    { watchFileOn, watchFileOff },
    session,
    projects,
    { editors: signal([editor]) },
    { state: () => state, adopt },
    reloadSettings
  )
  const notify = watchFileOn.mock.calls[0][2]
  const sources = createProjectSources(
    () => projects,
    () => [editor]
  )
  return {
    read,
    state,
    editor,
    adopt,
    projects,
    notify,
    reloadSettings,
    sources,
    watchFileOff,
    dispose: () => {
      dispose()
      backing.dispose()
    },
  }
}

it('adopts the latest external change without adding undo history or overwriting local edits', async () => {
  const { read, state, editor, adopt, notify, dispose } = setup()
  try {
    const slow = Promise.withResolvers<Uint8Array<ArrayBuffer>>()
    read.mockReturnValueOnce(slow.promise)
    notify('change', '/project/main.kcl')
    notify('change', '/project/main.kcl')
    await vi.waitFor(() => expect(editor.contents.peek()).toBe('new'))
    slow.resolve(new TextEncoder().encode('obsolete'))
    await slow.promise
    state.value = { dirty: true, saving: false }
    notify('change', '/project/main.kcl')
    expect(read).toHaveBeenCalledTimes(2)
    expect(editor.undo()).toBe(false)
    expect(adopt).toHaveBeenCalledExactlyOnceWith(editor, 'new')
  } finally {
    dispose()
  }
})

it('invalidates imported geometry independently of settings and generated thumbnails, only for the owning opening', () => {
  const { projects, notify, sources, reloadSettings, watchFileOff, dispose } =
    setup()
  try {
    const original = sources.revision.peek()
    notify('change', '/project/project.toml')
    notify('change', '/project/.zoo/thumbnail.png')
    expect(sources.revision.peek()).toBe(original)
    notify('change', '/project/part.step')
    expect(sources.revision.peek()).not.toBe(original)
    projects.closeProject()
    notify('change', '/project/project.toml')
    expect(reloadSettings).toHaveBeenCalledOnce()
    expect(watchFileOff).toHaveBeenCalledOnce()
  } finally {
    dispose()
  }
})
