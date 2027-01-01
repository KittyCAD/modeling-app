import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import CommandBarTextareaInput from '@src/components/CommandBar/CommandBarTextareaInput'

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    commands: {
      useState: () => ({ context: { argumentsToSubmit: {} } }),
    },
  }),
}))

it('leaves Shift+Enter to the textarea for native undo and submits on Enter', () => {
  const onSubmit = vi.fn()
  render(
    <CommandBarTextareaInput
      arg={{ inputType: 'text', name: 'description', required: true }}
      stepBack={vi.fn()}
      onSubmit={onSubmit}
    />
  )
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  fireEvent.input(field, { target: { value: 'Parts and Fins' } })
  field.setSelectionRange(5, 10)
  expect(fireEvent.keyDown(field, { key: 'Enter', shiftKey: true })).toBe(true)
  expect(field.value).toBe('Parts and Fins')
  expect(onSubmit).not.toHaveBeenCalled()

  // Cmd+Enter still inserts a line break if insertText is unavailable.
  expect(fireEvent.keyDown(field, { key: 'Enter', metaKey: true })).toBe(false)
  expect(field.value).toBe('Parts\nFins')
  expect(field.selectionStart).toBe(6)
  expect(onSubmit).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false)
  expect(onSubmit).toHaveBeenCalledWith('Parts\nFins')
})
