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
