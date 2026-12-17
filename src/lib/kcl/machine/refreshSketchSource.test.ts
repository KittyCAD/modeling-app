import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import { refreshSketchSource } from '@src/lib/kcl/machine/refreshSketchSource'

function fixture() {
  const backing = createEditorDocument('previous')
  const editor: Editor = {
    ...backing.document,
    get state() {
      return backing.document.state
    },
    id: Symbol(),
    src: signal('/main.kcl'),
    classification: signal({ languageId: 'kcl' }),
    readOnly: signal(false),
  }
  const state = signal({ dirty: false, saving: false })
  const adopt = vi.fn(() => undefined)
  const read = vi.fn(async () => 'updated')
  const lifetime = new AbortController()
  const refresh = () =>
    refreshSketchSource(
      editor,
      lifetime.signal,
      { state: () => state, adopt },
      undefined,
      read
    )
  return {
    editor,
    state,
    read,
    refresh,
    adopt,
    lifetime,
    dispose: backing.dispose,
  }
}

it('adopts newer local source once, without putting the storage update in undo history', async () => {
  const { editor, refresh, adopt, dispose } = fixture()
  try {
    await refresh()
    await refresh()
    expect(editor.contents.peek()).toBe('updated')
    expect(editor.undo()).toBe(false)
    expect(adopt).toHaveBeenCalledExactlyOnceWith(editor, 'updated')
  } finally {
    dispose()
  }
})

it('keeps local changes during a slow read and skips reads behind an outstanding write', async () => {
  const { editor, refresh, adopt, dispose, state, read } = fixture()
  try {
    state.value = { dirty: false, saving: true }
    await refresh()
    state.value = { dirty: true, saving: false }
    await refresh()
    expect(read).not.toHaveBeenCalled()
    state.value = { dirty: false, saving: false }
    const pending = refresh()
    editor.dispatch({ changes: { from: 0, insert: 'new ' } })
    await pending
    expect(read).toHaveBeenCalledOnce()
    expect(editor.contents.peek()).toBe('new previous')
    expect(adopt).not.toHaveBeenCalled()
  } finally {
    dispose()
  }
})
