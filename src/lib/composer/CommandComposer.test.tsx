import {
  composerInputsFacet,
  composerBehaviorsFacet,
  type ComposerBehavior,
  type ArgumentRenderer,
} from '@src/lib/composer/registry/contract'
import { defineOperation, deferOperation } from '@src/lib/commands/operation'
import { Effect, Schema } from 'effect'
import { COMMAND_PALETTE_USAGE_STORAGE_KEY } from '@src/lib/commandPaletteUsage'
import type { Command } from '@src/lib/commandTypes'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  forms: new Set<symbol>(),
  registerForm() {
    const id = Symbol()
    this.forms.add(id)
    return () => {
      this.forms.delete(id)
    }
  },
  renderers: [] as ArgumentRenderer[],
  behaviors: [] as ComposerBehavior[],
  score: vi.fn(async () => [] as number[]),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      observe: (facet: unknown) => ({
        value:
          facet === composerInputsFacet
            ? mocks.renderers
            : facet === composerBehaviorsFacet
              ? mocks.behaviors
              : [],
      }),
      optional: () => mocks,
    },
    commands: {
      send: mocks.send,
      actor: { getSnapshot: () => ({ context: {} }) },
    },
  }),
}))

import { EditorView } from '@codemirror/view'
import { CommandComposer } from '@src/lib/composer/CommandComposer'
import { act } from '@testing-library/react'

function command(id: string, displayName: string): Command {
  return {
    id,
    name: id,
    groupId: 'test',
    displayName,
    scopes: GLOBAL_COMMAND_SCOPES,
    needsReview: false,
    operation: deferOperation(() => {}),
  }
}

function searchForReset() {
  const view = EditorView.findFromDOM(screen.getByTestId('cmd-bar-search'))!
  act(() =>
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: 'reset' },
    })
  )
}

beforeEach(() => {
  mocks.send.mockClear()
  mocks.renderers = []
  globalThis.localStorage.removeItem(COMMAND_PALETTE_USAGE_STORAGE_KEY)
})

test('promotes a selected search result after remounting, including keyboard order', async () => {
  const resetLayout = command('reset-layout', 'Reset layout')
  const resetView = command('reset-view', 'Reset view')
  const options = [resetLayout, resetView]

  const firstRender = render(<CommandComposer options={options} />)
  searchForReset()

  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Reset layout')

  fireEvent.click(screen.getByRole('option', { name: 'Reset view' }))

  expect(mocks.send).toHaveBeenCalledWith({
    type: 'Select command',
    data: { command: resetView },
  })
  expect(
    globalThis.localStorage.getItem(COMMAND_PALETTE_USAGE_STORAGE_KEY)
  ).not.toBeNull()

  firstRender.unmount()

  render(<CommandComposer options={options} />)
  searchForReset()

  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Reset view')
  const input = screen.getByTestId('cmd-bar-search')
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'End' })
  await waitFor(() =>
    expect(
      screen.getByRole('option', { name: 'Reset layout' })
    ).toHaveAttribute('id', input.getAttribute('aria-activedescendant'))
  )
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.send).toHaveBeenLastCalledWith({
    type: 'Select command',
    data: { command: resetLayout },
  })
})

test('keyboard selection follows filtered order and skips disabled commands', async () => {
  const options = Array.from({ length: 100 }, (_, index) =>
    command(`command-${index}`, `Command ${String(index).padStart(3, '0')}`)
  )
  const resetView = command('reset-view', 'Reset view')
  const resetLayout = command('reset-layout', 'Reset layout')
  resetLayout.disabled = true
  options.push(resetView, resetLayout)
  render(<CommandComposer options={options} />)
  const input = screen.getByTestId('cmd-bar-search')
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'End' })
  await waitFor(() =>
    expect(screen.getByRole('option', { name: 'Reset view' })).toHaveAttribute(
      'id',
      input.getAttribute('aria-activedescendant')
    )
  )

  searchForReset()
  expect(screen.getAllByRole('option')).toHaveLength(2)
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(mocks.send).toHaveBeenCalledWith({
    type: 'Select command',
    data: { command: resetView },
  })
})

test('a delayed suggestion never steals Enter from the message', async () => {
  const onSubmit = vi.fn()
  const candidate = command('shell', 'Shell')
  mocks.score.mockResolvedValue([0.8])
  render(
    <CommandComposer
      inline
      options={[candidate]}
      initialText="make it hollow"
      onSubmit={onSubmit}
    />
  )
  const suggested = await screen.findByRole('option', { name: /Shell/ })
  expect(suggested).toHaveAttribute('aria-selected', 'false')
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('make it hollow'))
  expect(mocks.send).not.toHaveBeenCalled()
})

test('a result for a previous command catalog cannot select its replacement', async () => {
  const oldRequest = Promise.withResolvers<number[]>()
  mocks.score
    .mockReset()
    .mockReturnValueOnce(oldRequest.promise)
    .mockResolvedValue([])
  const props = { initialText: 'make it hollow' }
  const { rerender } = render(
    <CommandComposer {...props} options={[command('shell', 'Shell')]} />
  )
  await waitFor(() => expect(mocks.score).toHaveBeenCalledOnce())
  rerender(
    <CommandComposer {...props} options={[command('delete', 'Delete')]} />
  )
  await act(async () => oldRequest.resolve([0.92]))
  expect(screen.queryByRole('option', { name: /Delete/ })).toBeNull()
})

test('the command chip and Escape restore the same editor, query and cursor', () => {
  const cancel = vi.fn()
  const item: Command = {
    ...command('rename', 'Rename'),
    description: 'Rename the current project',
    onCancel: cancel,
    args: { name: { inputType: 'string', required: true } },
  }
  mocks.renderers = [
    { id: 'string', Component: ({ props }) => <input {...props} /> },
  ]
  render(<CommandComposer inline options={[item]} initialText="Rename" />)
  const input = screen.getByRole('textbox')
  const editor = EditorView.findFromDOM(input)!
  act(() => editor.dispatch({ selection: { anchor: 2 } }))
  for (const exit of ['chip', 'escape']) {
    fireEvent.click(
      screen.getByRole('option', { name: /Rename the current project/ })
    )
    expect(mocks.forms.size).toBe(1)
    expect(screen.getByRole('dialog')).toHaveAttribute('popover', 'manual')
    expect(screen.queryByText('About this command')).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
    const field = screen.getByLabelText('Name')
    expect(field).toHaveFocus()
    if (exit === 'chip')
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    else fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mocks.forms.size).toBe(0)
    expect(input).toHaveFocus()
    expect(input).toHaveTextContent('Rename')
    expect(editor.state.selection.main.anchor).toBe(2)
  }
  expect(cancel).toHaveBeenCalledTimes(2)
})

test('inline forms use a contributed renderer and run the same operation as a headless caller', async () => {
  const run = vi.fn()
  const rename = defineOperation(
    Schema.Struct({ name: Schema.Trim }),
    ({ name }) => Effect.sync(() => run(name))
  )
  const item: Command = {
    ...command('rename', 'Rename'),
    args: {
      name: { inputType: 'string', renderer: 'demo.name', required: true },
    },
    operation: rename,
  }
  mocks.renderers = [
    {
      id: 'demo.name',
      Component: ({ props, update }) => (
        <input
          {...props}
          placeholder="Name here"
          onChange={(e) => update(e.target.value)}
        />
      ),
    },
  ]
  const chat = vi.fn()
  render(
    <CommandComposer
      inline
      options={[item]}
      initialText="Rename"
      onSubmit={chat}
    />
  )
  fireEvent.click(screen.getByRole('option', { name: 'Rename' }))
  fireEvent.change(await screen.findByPlaceholderText('Name here'), {
    target: { value: '  Part  ' },
  })
  fireEvent.click(screen.getByText('Run'))
  await waitFor(() => expect(run).toHaveBeenCalledExactlyOnceWith('Part'))
  await Effect.runPromise(rename.invoke({ name: '  Part  ' }))
  expect(run.mock.calls).toEqual([['Part'], ['Part']])
  expect(chat).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
})

test('capture commands stage images in the initiating palette without closing it or sending the query', async () => {
  const file = new File(['test'], 'capture.png', { type: 'image/png' })
  const capture = {
    ...command('capture.select', 'Capture screenshot'),
    id: 'capture.select',
    displayName: 'Capture screenshot',
    operation: deferOperation(
      vi
        .fn<() => Promise<File | undefined>>()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(file)
    ),
  }
  render(
    <CommandComposer
      options={[]}
      initialText="captr screenshot"
      attachmentSources={[{ id: capture.id, command: capture }]}
    />
  )
  const input = screen.getByTestId('cmd-bar-search')
  await act(async () => {
    fireEvent.click(screen.getByRole('option', { name: 'Capture screenshot' }))
  })
  expect(input).toHaveTextContent('captr screenshot')
  expect(screen.queryByText(file.name)).not.toBeInTheDocument()
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter' })
  })
  expect(await screen.findByText(file.name)).toBeVisible()
  expect(input).not.toHaveTextContent('captr screenshot')
  expect(mocks.send).not.toHaveBeenCalled()
})

test('chat waits for a slash even for an exact command and never sends a slash query', async () => {
  const onSubmit = vi.fn()
  const reset = command('reset-view', 'Reset view')
  render(
    <CommandComposer
      inline
      surface="conversation"
      options={[reset]}
      initialText="Reset view"
      onSubmit={onSubmit}
    />
  )
  const input = screen.getByRole('textbox')
  expect(screen.queryByRole('listbox')).toBeNull()
  const editor = EditorView.findFromDOM(input)!
  act(() => editor.dispatch({ changes: { from: 0, insert: '/' } }))
  expect(screen.getByRole('option', { name: 'Reset view' })).toBeVisible()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSubmit).not.toHaveBeenCalled()
  expect(mocks.send).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
  expect(mocks.send).toHaveBeenCalledWith({
    type: 'Select command',
    data: { command: expect.objectContaining({ id: reset.id }) },
  })
})

test('a conversation menu stays out of the global command palette', () => {
  const menu = vi.fn(() => [])
  mocks.behaviors.push({ id: 'chat.references', surface: 'conversation', menu })
  try {
    const view = render(<CommandComposer options={[]} initialText="$met" />)
    expect(menu).not.toHaveBeenCalled()
    view.rerender(
      <CommandComposer options={[]} surface="conversation" initialText="$met" />
    )
    expect(menu).toHaveBeenCalled()
  } finally {
    mocks.behaviors.length = 0
  }
})

test('Escape closes global search from the editor, results or a palette control', () => {
  render(
    <CommandComposer
      options={[command('rename', 'Rename')]}
      attachmentSources={[
        { id: 'file', menu: { label: 'Attach file', run: vi.fn() } },
      ]}
    />
  )
  const input = screen.getByTestId('cmd-bar-search')
  const list = screen.getByRole('listbox')
  const control = screen.getByRole('button', { name: 'Add attachment' })
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
  expect(mocks.send).not.toHaveBeenCalled()
  const editor = EditorView.findFromDOM(input)!
  act(() =>
    editor.dispatch({
      changes: { from: 0, insert: 'ren' },
      selection: { anchor: 0, head: 3 },
    })
  )
  for (const target of [input, list, control]) {
    mocks.send.mockClear()
    fireEvent.keyDown(target, { key: 'Escape' })
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith({ type: 'Close' })
  }
})
