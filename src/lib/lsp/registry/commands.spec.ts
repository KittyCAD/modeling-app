import { LSPClient, type Transport } from '@codemirror/lsp-client'
import { Compartment, EditorState, StateEffect } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { fireEvent, within } from '@testing-library/react'
import { Registry, provide } from 'plankton'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { expect, it, onTestFinished, vi } from 'vitest'
import { languageCommands } from '@src/lib/lsp/registry/commands'
import { commandScopeService } from '@src/registry/contracts/commands'
import { keymapService } from '@src/registry/contracts/keymap'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { commandsExtension } from '@src/registry/extensions/commands'
import keymapExtension from '@src/registry/extensions/keymap'

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => ({ version: 2, bindings: [] }),
  writeUserKeymapFile: async () => {},
}))

async function setup(definitionProvider = true) {
  const registry = new Registry()
  const commands = languageCommands(() =>
    registry.optional(commandScopeService)
  )
  await registry.configure([
    provide(fileOperationsService, testFileOperations),
    commandsExtension,
    keymapExtension,
    ...commands.items,
    provideWasmPromise(() => new Promise(() => {})),
  ])
  onTestFinished(() => registry.dispose())
  const messages: string[] = []
  const client = new LSPClient()
  let receive: (message: string) => void
  const transport: Transport = {
    subscribe: (fn) => {
      receive = fn
    },
    unsubscribe: () => {},
    send(message) {
      const { method, id } = JSON.parse(message)
      messages.push(method)
      if (id === undefined) return
      const result =
        method === 'initialize'
          ? {
              capabilities: {
                renameProvider: true,
                definitionProvider,
                documentFormattingProvider: true,
              },
            }
          : method === 'textDocument/formatting'
            ? [
                {
                  range: {
                    start: { line: 0, character: 0 },
                    end: { line: 0, character: 1 },
                  },
                  newText: 'b',
                },
              ]
            : null
      queueMicrotask(() =>
        receive(JSON.stringify({ jsonrpc: '2.0', id, result }))
      )
    },
  }
  client.connect(transport)
  await client.initializing
  onTestFinished(() => client.disconnect())
  const binding = new Compartment()
  function code(name: string) {
    const view = new EditorView({
      parent: document.body,
      doc: 'a = 1',
      extensions: [
        commands.focus,
        binding.of(client.plugin('file:///' + name, 'kcl')),
      ],
    })
    onTestFinished(() => view.destroy())
    return view
  }
  return { code, keys: registry.required(keymapService), messages, binding }
}

it('routes symbol rename to the focused view, respects remaps, and leaves F2 alone', async () => {
  const { code, keys } = await setup()
  const first = code('first.kcl')
  const second = code('second.kcl')
  const rename = (view: EditorView) =>
    within(view.dom).queryByRole('textbox', { name: /New name/ })
  first.focus()
  fireEvent.keyDown(first.contentDOM, { key: 'F2', code: 'F2' })
  expect(rename(first)).toBeNull()
  second.focus()
  // KCL can add its rename hint after the editor gets focus.
  second.dispatch({
    effects: StateEffect.appendConfig.of(
      EditorState.phrases.of({
        'New name': 'New name (start at the declaration)',
      })
    ),
  })
  fireEvent.keyDown(second.contentDOM, {
    key: 'F2',
    code: 'F2',
    shiftKey: true,
  })
  await vi.waitFor(() => expect(rename(second)).toBeTruthy())
  expect(rename(first)).toBeNull()
  await keys.addUserBinding({ command: 'zds.lsp.rename', keystrokes: ['f4'] })
  first.focus()
  fireEvent.keyDown(first.contentDOM, { key: 'F2', code: 'F2', shiftKey: true })
  expect(rename(first)).toBeNull()
  fireEvent.keyDown(first.contentDOM, { key: 'F4', code: 'F4' })
  await vi.waitFor(() => expect(rename(first)).toBeTruthy())
})

it('leaves F12 unclaimed when the focused server lacks definition support', async () => {
  const { code, messages } = await setup(false)
  const view = code('main.kcl')
  view.focus()
  expect(fireEvent.keyDown(view.contentDOM, { key: 'F12', code: 'F12' })).toBe(
    true
  )
  expect(messages).not.toContain('textDocument/definition')
})

it('uses the configured format shortcut and drops commands when language support leaves', async () => {
  const { code, keys, messages, binding } = await setup()
  const view = code('code.kcl')
  view.focus()
  await keys.addUserBinding({
    command: 'zds.editor.format',
    keystrokes: ['f6'],
  })
  fireEvent.keyDown(view.contentDOM, {
    key: 'f',
    code: 'KeyF',
    altKey: true,
    shiftKey: true,
  })
  expect(messages).not.toContain('textDocument/formatting')
  fireEvent.keyDown(view.contentDOM, { key: 'F6', code: 'F6' })
  await vi.waitFor(() => expect(view.state.doc.toString()).toBe('b = 1'))
  view.dispatch({
    effects: StateEffect.appendConfig.of(EditorState.readOnly.of(true)),
  })
  fireEvent.keyDown(view.contentDOM, { key: 'F6', code: 'F6' })
  expect(
    messages.filter((method) => method === 'textDocument/formatting')
  ).toHaveLength(1)
  fireEvent.keyDown(view.contentDOM, { key: 'F12', code: 'F12' })
  await vi.waitFor(() => expect(messages).toContain('textDocument/definition'))
  view.dispatch({ effects: binding.reconfigure([]) })
  expect(fireEvent.keyDown(view.contentDOM, { key: 'F12', code: 'F12' })).toBe(
    true
  )
  expect(
    messages.filter((method) => method === 'textDocument/definition')
  ).toHaveLength(1)
})
