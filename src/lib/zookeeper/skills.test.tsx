import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Composer } from '@src/lib/composer/Composer'
import { skillBehavior } from '@src/lib/zookeeper/skills'

it('completes an editable reference and reads its instructions only on send', async () => {
  const read = vi.fn(async () => 'Use metric units.')
  const send = vi.fn()
  const skills = skillBehavior(['metric'], {
    read,
    write: vi.fn(),
    remove: vi.fn(),
    list: vi.fn(),
  })
  render(
    <Composer
      label="Message"
      surface="conversation"
      behaviors={[skills]}
      initialText="Design $met"
      onSubmit={send}
    />
  )
  const input = screen.getByLabelText('Message')
  await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
  expect(input.querySelector('.cm-composer-chip')).toHaveTextContent('$metric')
  expect(read).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      'Design $metric \n\nInstructions for $metric:\nUse metric units.'
    )
  )
  expect(read).toHaveBeenCalledWith('metric.md')
})
