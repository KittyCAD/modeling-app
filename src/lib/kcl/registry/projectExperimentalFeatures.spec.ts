import { signal } from '@preact/signals-core'
import { renderHook, waitFor } from '@testing-library/react'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import { useProjectExperimentalFeaturesCommand } from '@src/lib/kcl/registry/projectExperimentalFeatures'
import type { EditorSave } from '@src/lib/save/registry/contract'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { assert, expect, it, vi } from 'vitest'

it('saves an undoable annotation and retires the command when the active file changes', async () => {
  const wasm = loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
  const send = vi.fn<CommandSystemService['send']>()
  const commands = { send }
  const first = createEditorDocument('')
  const notes = createEditorDocument('# Notes')
  const editor = (
    doc: ReturnType<typeof createEditorDocument>,
    languageId: string
  ): Editor => ({
    ...doc.document,
    get state() {
      return doc.document.state
    },
    id: Symbol(languageId),
    classification: signal({ languageId }),
    src: signal(languageId === 'kcl' ? '/main.kcl' : '/notes.md'),
    readOnly: signal(false),
  })
  const kcl = editor(first, 'kcl')
  const markdown = editor(notes, 'markdown')
  const persisted = new Map<Editor, string>()
  const save: EditorSave = {
    lastFocusedEditor: signal(undefined),
    state: () => signal({ dirty: false, saving: false }),
    adopt: () => undefined,
    save: async (target) => {
      persisted.set(target, target.contents.peek())
      return undefined
    },
  }
  const projectLifetime = new AbortController().signal
  const { rerender, unmount } = renderHook(
    (active: Editor) =>
      useProjectExperimentalFeaturesCommand({
        editor: active,
        commands,
        wasm,
        save,
        projectLifetime,
        render: undefined,
      }),
    { initialProps: kcl }
  )
  try {
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    const added = send.mock.calls[0][0]
    assert(added.type === 'Add commands')
    const [command] = added.data.commands
    expect(command.displayName).toBe('Set experimental features flag')
    await command.onSubmit({ level: 'Warn' })
    expect(persisted.get(kcl)).toContain('experimentalFeatures = warn')
    expect(kcl.undo()).toBe(true)
    expect(kcl.contents.peek()).toBe('')
    rerender(markdown)
    expect(send.mock.lastCall?.[0]).toEqual({
      type: 'Remove commands',
      data: { commands: [command] },
    })
    await command.onSubmit({ level: 'Allow' })
    expect(kcl.contents.peek()).toBe('')
    expect(markdown.contents.peek()).toBe('# Notes')
  } finally {
    unmount()
    first.dispose()
    notes.dispose()
  }
})
