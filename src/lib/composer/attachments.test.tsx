import { deferOperation } from '@src/lib/commands/operation'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'
import { signal } from '@preact/signals-core'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Composer } from '@src/lib/composer/Composer'

it('tracks a mode selection, respects dismissal and sends only the visible context', async () => {
  const selected = signal('edge A')
  const send = vi.fn().mockReturnValueOnce(false)
  render(
    <Composer
      surface="conversation"
      label="Prompt"
      initialText="Explain"
      behaviors={[]}
      onSubmit={send}
      attachmentSources={[
        {
          id: 'geometry',
          automatic: () => ({
            revision: selected.value,
            label: selected.value,
            reference: selected.value,
          }),
        },
        {
          id: 'notes',
          automatic: () => ({
            revision: 1,
            label: 'Notes',
            text: 'Use millimeters',
          }),
        },
      ]}
    />
  )
  const input = screen.getByLabelText('Prompt')
  const remove = screen.getByRole('button', { name: 'Remove edge A' })
  remove.focus()
  fireEvent.click(remove)
  expect(input).toHaveFocus()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(send).toHaveBeenCalledWith('Explain\n\nUse millimeters', {
    files: [],
    references: [],
  })
  expect(screen.queryByText('edge A')).toBeNull()
  await act(async () => {
    selected.value = 'edge B'
  })
  expect(await screen.findByText('edge B')).toBeInTheDocument()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(send).toHaveBeenLastCalledWith('Explain\n\nUse millimeters', {
    files: [],
    references: ['edge B'],
  })
})

it('routes contributed drops to message actions and keeps the chip after a rejected send', () => {
  const run = vi.fn()
  const send = vi.fn().mockReturnValueOnce(false)
  const file = new File(['a'], 'part.step')
  const read = vi.fn(() => [file])
  render(
    <Composer
      surface="palette"
      label="Prompt"
      initialText="Open"
      behaviors={[
        {
          id: 'commands',
          actions: () => [{ id: 'open', label: 'Open', run }],
          fallback: () => [
            { id: 'ask', label: 'Ask', message: true, run: send },
          ],
        },
      ]}
      attachmentSources={[
        {
          id: 'part',
          drop: {
            accepts: (types) => types.includes('application/part'),
            read,
          },
        },
      ]}
    />
  )
  const input = screen.getByLabelText('Prompt')
  fireEvent.drop(input, { dataTransfer: { types: ['application/part'] } })
  expect(read).toHaveBeenCalledOnce()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(run).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledWith('Open', { files: [file], references: [] })
  expect(screen.getByText('part.step')).toBeInTheDocument()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.queryByText('part.step')).toBeNull()
})

it('adds multiple captures from the plus menu without replacing the prompt', async () => {
  const send = vi.fn()
  const files = ['first.png', 'second.png'].map(
    (name) => new File(['image'], name, { type: 'image/png' })
  )
  const onSubmit = vi
    .fn()
    .mockResolvedValueOnce(files[0])
    .mockResolvedValueOnce(files[1])
  render(
    <Composer
      label="Prompt"
      surface="conversation"
      initialText="Compare these"
      behaviors={[]}
      onSubmit={send}
      attachmentSources={[
        {
          id: 'capture',
          command: {
            id: 'capture',
            name: 'capture',
            displayName: 'Capture screenshot',
            groupId: 'Capture',
            scopes: GLOBAL_COMMAND_SCOPES,
            needsReview: false,
            operation: deferOperation(onSubmit),
          },
        },
      ]}
    />
  )
  for (const file of files) {
    fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }))
    fireEvent.click(await screen.findByText('Capture screenshot'))
    expect(await screen.findByText(file.name)).toBeVisible()
  }
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByLabelText('Prompt'), { key: 'Enter' })
  expect(send).toHaveBeenCalledWith('Compare these', { files, references: [] })
})
