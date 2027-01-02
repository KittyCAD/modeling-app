import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { projectEdits } from '@src/lib/projectSession/projectEdits'

function opening(root: string) {
  return {
    signal: new AbortController().signal,
    project: signal({
      metadata: { readWriteAccess: true },
      contents: { path: root },
    }),
  } as unknown as OpenProjectSession
}

function fixture() {
  const reopened = opening('/A')
  let current: OpenProjectSession | undefined
  const backing = createEditorDocument('previous')
  const editor: Editor = {
    ...backing.document,
    get state() {
      return backing.document.state
    },
    id: Symbol(),
    src: signal('/A/main.kcl'),
    classification: signal({ languageId: 'kcl' }),
    readOnly: signal(false),
  }
  const state = signal({ dirty: false, saving: false })
  const adopt = vi.fn()
  const write = vi.fn(async () => {})
  const operations = projectEdits(
    () => current,
    { applyEdits: write },
    {
      editors: signal([editor]),
      openingFor: () => current,
      closeEditor: vi.fn(),
    },
    { state: () => state, adopt, withSourceLock: (_, run) => run() }
  )
  return {
    editor,
    adopt,
    state,
    write,
    dispose: backing.dispose,
    reopen: () => {
      current = reopened
    },
    switchProject: () => {
      current = opening('/B')
    },
    apply: () =>
      operations.applyEdits('/A', [
        { path: '/A/main.kcl', contents: 'updated' },
      ]),
  }
}

it('adopts the completed write in an Editor reopened while the turn was writing', async () => {
  const f = fixture()
  try {
    f.write.mockImplementationOnce(async () => f.reopen())
    await f.apply()
    expect(f.editor.contents.peek()).toBe('updated')
    expect(f.adopt).toHaveBeenCalledWith(f.editor, 'updated')
  } finally {
    f.dispose()
  }
})

it('updates an already reopened Editor after a background turn finishes', async () => {
  const f = fixture()
  try {
    f.reopen()
    await f.apply()
    expect(f.editor.contents.peek()).toBe('updated')
    expect(f.adopt).toHaveBeenCalledOnce()
  } finally {
    f.dispose()
  }
})

it('writes to storage while Home or an unrelated project is selected', async () => {
  const f = fixture()
  try {
    await f.apply()
    f.switchProject()
    await f.apply()
    expect(f.write).toHaveBeenCalledTimes(2)
    expect(f.editor.contents.peek()).toBe('previous')
    expect(f.adopt).not.toHaveBeenCalled()
  } finally {
    f.dispose()
  }
})

it('protects unsaved changes in the reopened Editor before writing to disk', async () => {
  const f = fixture()
  try {
    f.reopen()
    f.state.value = { dirty: true, saving: false }
    await expect(f.apply()).rejects.toThrow('Save your edits')
    expect(f.write).not.toHaveBeenCalled()
  } finally {
    f.dispose()
  }
})

it('abandons a retained write if the project closes while waiting for earlier saves', async () => {
  const lifetime = new AbortController()
  const write = vi.fn(async () => {})
  const project = opening('/A')
  const edits = projectEdits(
    { ...project, signal: lifetime.signal },
    { applyEdits: write },
    {
      editors: signal<Editor[]>([]),
      openingFor: () => project,
      closeEditor: vi.fn(),
    },
    {
      state: vi.fn(),
      adopt: vi.fn(),
      withSourceLock: (_, run) => {
        lifetime.abort()
        return run()
      },
    }
  )
  await expect(
    edits.applyEdits('/A', [{ path: '/A/main.kcl', contents: 'new' }])
  ).rejects.toThrow('closed')
  expect(write).not.toHaveBeenCalled()
})

it('checks write access again after waiting for autosave', async () => {
  const target = opening('/A')
  const project = signal(target.project.peek())
  const write = vi.fn(async () => {})
  const edits = projectEdits(
    { ...target, project },
    { applyEdits: write },
    {
      editors: signal<Editor[]>([]),
      openingFor: () => target,
      closeEditor: vi.fn(),
    },
    {
      state: vi.fn(),
      adopt: vi.fn(),
      withSourceLock: (_, run) => {
        project.value = {
          ...project.peek(),
          metadata: { ...project.peek().metadata, readWriteAccess: false },
        }
        return run()
      },
    }
  )
  await expect(
    edits.applyEdits('/A', [{ path: '/A/main.kcl', contents: 'new' }])
  ).rejects.toThrow('read-only')
  expect(write).not.toHaveBeenCalled()
})
