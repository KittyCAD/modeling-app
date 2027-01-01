import { createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn())

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    commands: {
      useState: () => ({ context: { argumentsToSubmit: {} } }),
      send,
    },
  }),
}))

import CommandBarTextareaInput from '@src/components/CommandBar/CommandBarTextareaInput'

afterEach(() => {
  send.mockClear()
})

function renderDescription() {
  const onSubmit = vi.fn()
  const onParentKeyDown = vi.fn()
  render(
    <fieldset onKeyDown={onParentKeyDown}>
      <CommandBarTextareaInput
        arg={{ inputType: 'text', name: 'Description', required: true }}
        stepBack={vi.fn()}
        onSubmit={onSubmit}
      />
    </fieldset>
  )
  const field = screen.getByRole('textbox', { name: 'Description' })
  fireEvent.change(field, { target: { value: 'Parts' } })
  return { field, onSubmit, onParentKeyDown }
}

it.each(['Enter', 'Escape'])(
  'leaves %s to the input method during composition',
  (key) => {
    const { field, onSubmit, onParentKeyDown } = renderDescription()
    const event = createEvent.keyDown(field, { key, isComposing: true })
    fireEvent(field, event)

    expect(onSubmit).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(onParentKeyDown).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  }
)

it('submits on Enter outside composition', () => {
  const { field, onSubmit } = renderDescription()
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(onSubmit).toHaveBeenCalledWith('Parts')
})

it('closes on Escape outside composition', () => {
  const { field, onParentKeyDown } = renderDescription()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(send).toHaveBeenCalledWith({ type: 'Close' })
  expect(onParentKeyDown).toHaveBeenCalledOnce()
})
