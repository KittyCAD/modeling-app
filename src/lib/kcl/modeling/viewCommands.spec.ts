import { createEditorSave } from '@src/lib/save/save'
import { attachAutosave } from '@src/lib/save/autosave/autosave'
import { EDITOR_SAVE_DEBOUNCE_MS } from '@src/lib/constants'
import { expect, it, beforeAll, vi } from 'vitest'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { modelingTestContext } from '@src/lib/kcl/modeling/testContext'
import {
  setViewFileUnits,
  setViewExperimentalFeatures,
} from '@src/lib/kcl/modeling/viewCommands'
let wasm: ModuleType
beforeAll(async () => {
  wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
})
it('renders the bound document after a unit change and keeps the edit undoable', async () => {
  const first = modelingTestContext(),
    second = modelingTestContext()
  first.context.wasm = Promise.resolve(wasm)
  const before = first.editor.contents.peek()
  let renderedSource: string | undefined
  const render = vi
    .spyOn(first.context, 'render')
    .mockImplementation(async () => {
      renderedSource = first.editor.contents.peek()
    })
  try {
    expect(await setViewFileUnits(first.context, 'in')).toBeUndefined()
    expect(first.editor.contents.peek()).toContain('defaultLengthUnit = in')
    expect(render).toHaveBeenCalledOnce()
    expect(renderedSource).toBe(first.editor.contents.peek())
    expect(second.context.render).not.toHaveBeenCalled()
    expect(second.editor.contents.peek()).toBe(before)
    expect(first.editor.undo()).toBe(true)
    expect(first.editor.contents.peek()).toBe(before)
  } finally {
    first.dispose()
    second.dispose()
  }
})
it.each(['source edit', 'read-only', 'preview', 'close'] as const)(
  'leaves the document alone when %s happens while loading WASM',
  async (change) => {
    const view = modelingTestContext()
    let resolve!: (value: ModuleType) => void
    view.context.wasm = new Promise((done) => {
      resolve = done
    })
    try {
      const pending = setViewFileUnits(view.context, 'in')
      if (change === 'source edit')
        view.editor.dispatch({ changes: { from: 0, insert: '// changed\n' } })
      if (change === 'read-only') view.editor.readOnly.value = true
      if (change === 'preview') view.preview.value = true
      if (change === 'close') view.dispose()
      const before = view.editor.contents.peek()
      resolve(wasm)
      expect(await pending).toBeInstanceOf(Error)
      expect(view.editor.contents.peek()).toBe(before)
      expect(view.context.render).not.toHaveBeenCalled()
    } finally {
      view.dispose()
    }
  }
)

it('updates experimental features only in the owning editor, renders its new source, and supports undo', async () => {
  const first = modelingTestContext(),
    second = modelingTestContext()
  first.context.wasm = Promise.resolve(wasm)
  const before = first.editor.contents.peek()
  let renderedSource: string | undefined
  vi.spyOn(first.context, 'render').mockImplementation(async () => {
    renderedSource = first.editor.contents.peek()
  })
  try {
    expect(
      await setViewExperimentalFeatures(first.editor, first.context, {
        type: 'Warn',
      })
    ).toBeUndefined()
    expect(first.editor.contents.peek()).toContain(
      'experimentalFeatures = warn'
    )
    expect(first.editor.contents.peek()).toContain('kclVersion = 3.0')
    expect(first.editor.contents.peek()).toContain('answer = 42')
    expect(renderedSource).toBe(first.editor.contents.peek())
    expect(second.editor.contents.peek()).toBe(before)
    expect(second.context.render).not.toHaveBeenCalled()
    expect(first.editor.undo()).toBe(true)
    expect(first.editor.contents.peek()).toBe(before)
  } finally {
    first.dispose()
    second.dispose()
  }
})

it.each(['source edit', 'source switch', 'read-only', 'close'] as const)(
  'rejects an experimental-features change when %s occurs during WASM loading',
  async (change) => {
    const view = modelingTestContext()
    const loading = Promise.withResolvers<ModuleType>()
    view.context.wasm = loading.promise
    try {
      const pending = setViewExperimentalFeatures(view.editor, view.context, {
        type: 'Allow',
      })
      if (change === 'source edit')
        view.editor.dispatch({ changes: { from: 0, insert: '// changed\n' } })
      if (change === 'source switch') view.editor.src.value = '/other.kcl'
      if (change === 'read-only') view.editor.readOnly.value = true
      if (change === 'close') view.dispose()
      const before = view.editor.contents.peek()
      loading.resolve(wasm)
      expect(await pending).toBeInstanceOf(Error)
      expect(view.editor.contents.peek()).toBe(before)
      expect(view.context.render).not.toHaveBeenCalled()
    } finally {
      view.dispose()
    }
  }
)

it('autosaves annotation-only experimental-feature edits and their undo through the shared document', async () => {
  const view = modelingTestContext()
  view.context.wasm = Promise.resolve(wasm)
  view.editor.dispatch({
    changes: { from: 0, to: view.editor.state.doc.length, insert: '' },
  })
  let disk = ''
  const saving = createEditorSave(() => [
    {
      id: 'file',
      matches: '*',
      onSave: ({ contents }) => {
        disk = contents
        return undefined
      },
    },
  ])
  const cleanup: Array<() => void> = []
  const host = {
    editor: view.editor,
    onDispose: (dispose: () => void) => cleanup.push(dispose),
  }
  saving.setup(host)
  attachAutosave(host, saving.service, () => true)
  vi.useFakeTimers()
  try {
    expect(
      await setViewExperimentalFeatures(view.editor, view.context, {
        type: 'Warn',
      })
    ).toBeUndefined()
    expect(saving.service.state(view.editor).peek().dirty).toBe(true)
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
    expect(disk).toBe('@settings(experimentalFeatures = warn)\n')
    const warnSource = disk
    expect(
      await setViewExperimentalFeatures(view.editor, view.context, {
        type: 'Allow',
      })
    ).toBeUndefined()
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
    expect(disk).toBe('@settings(experimentalFeatures = allow)\n')
    expect(view.editor.undo()).toBe(true)
    await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
    expect(disk).toBe(warnSource)
    expect(saving.service.state(view.editor).peek().dirty).toBe(false)
  } finally {
    for (const dispose of cleanup.reverse()) dispose()
    saving.dispose()
    view.dispose()
    vi.useRealTimers()
  }
})
