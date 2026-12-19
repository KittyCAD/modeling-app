import { userEvent } from '@testing-library/user-event'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { it, expect, vi } from 'vitest'
import { Composer } from '@src/lib/composer/Composer'

it('keeps a chat draft when running a palette command in another input', () => {
  const send = vi.fn()
  const run = vi.fn()
  const behaviors = [
    { id: 'example', actions: () => [{ id: 'do', label: 'Do it', run }] },
  ]
  render(
    <>
      <Composer
        label="Chat"
        surface="conversation"
        initialText="Hello"
        onSubmit={send}
        behaviors={behaviors}
      />
      <Composer
        label="Palette"
        surface="palette"
        initialText="do"
        behaviors={behaviors}
      />
    </>
  )
  fireEvent.keyDown(screen.getByLabelText('Palette'), { key: 'Enter' })
  expect(run).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Chat')).toHaveTextContent('Hello')
})

it('keeps newly typed text while an earlier submission finishes', async () => {
  const { promise, resolve } = Promise.withResolvers<undefined>()
  const send = vi.fn(() => promise)
  render(
    <Composer
      surface="conversation"
      label="Chat"
      initialText="first"
      onSubmit={send}
      behaviors={[]}
    />
  )
  const input = screen.getByLabelText('Chat')
  const editor = EditorView.findFromDOM(input)!
  fireEvent.keyDown(input, { key: 'Enter' })
  act(() => editor.dispatch({ changes: { from: 0, to: 5, insert: 'second' } }))
  await act(async () => resolve(undefined))
  await waitFor(() => expect(input).toHaveTextContent('second'))
  expect(send).toHaveBeenCalledWith('first')
})

it('dismisses floating results without losing the inline draft or running a hidden command', () => {
  const run = vi.fn()
  render(
    <Composer
      surface="inline"
      label="Welcome"
      initialText="draw"
      behaviors={[
        { id: 'draw', actions: () => [{ id: 'draw', label: 'Draw', run }] },
      ]}
    />
  )
  const input = screen.getByRole('textbox', { name: 'Welcome' })
  const list = screen.getByRole('listbox')
  expect(list).toHaveAttribute('popover', 'manual')
  expect(input).toHaveAttribute('aria-controls', list.id)
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(input).not.toHaveAttribute('aria-activedescendant')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(run).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true')
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(input).toHaveTextContent('draw')
})

it('moves from the highlighted suggestion on the first arrow press and keeps focus in the prompt', () => {
  const run = vi.fn()
  render(
    <Composer
      surface="inline"
      label="Prompt"
      initialText="Open"
      behaviors={[
        {
          id: 'commands',
          actions: () => [
            { id: 'first', label: 'Open project', run },
            { id: 'disabled', label: 'Open folder', disabled: true, run },
            { id: 'last', label: 'Open file', run },
          ],
        },
      ]}
    />
  )
  const prompt = screen.getByRole('textbox')
  act(() => prompt.focus())
  const first = screen.getByRole('option', { name: 'Open project' })
  const last = screen.getByRole('option', { name: 'Open file' })
  expect(prompt).toHaveAttribute('aria-activedescendant', first.id)
  fireEvent.keyDown(prompt, { key: 'ArrowDown' })
  expect(prompt).toHaveAttribute('aria-activedescendant', last.id)
  expect(last).toHaveAttribute('aria-selected', 'true')
  expect(prompt).toHaveFocus()
  fireEvent.keyDown(prompt, { key: 'ArrowUp' })
  expect(prompt).toHaveAttribute('aria-activedescendant', first.id)
  expect(run).not.toHaveBeenCalled()
})

it('gets palette suggestions out of the way while a secondary control has focus', () => {
  render(
    <Composer
      surface="palette"
      autoFocus
      label="Prompt"
      initialText="Open"
      behaviors={[
        {
          id: 'commands',
          actions: () => [{ id: 'first', label: 'Open project', run: vi.fn() }],
        },
      ]}
      controls={[
        { id: 'mode', Component: () => <button type="button">Mode</button> },
      ]}
    />
  )
  expect(screen.getByRole('listbox')).toBeVisible()
  act(() => screen.getByRole('button', { name: 'Mode' }).focus())
  expect(screen.queryByRole('listbox')).toBeNull()
  act(() => screen.getByRole('textbox').focus())
  expect(screen.getByRole('listbox')).toBeVisible()
})

it('tabs from the prompt to Add attachment before the other controls', async () => {
  const user = userEvent.setup()
  render(
    <Composer
      label="Prompt"
      surface="inline"
      behaviors={[]}
      attachmentSources={[
        {
          id: 'file',
          menu: { label: 'Attach a file', run: vi.fn() },
          automatic: () => ({ revision: 1, label: 'Plane', reference: 1 }),
        },
      ]}
      controls={[
        { id: 'mode', Component: () => <button type="button">Mode</button> },
      ]}
    />
  )
  await user.tab()
  expect(screen.getByRole('textbox')).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Add attachment' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Mode' })).toHaveFocus()
})
