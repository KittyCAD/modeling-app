import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { Composer } from '@src/lib/composer/Composer'
import { skillBehavior } from '@src/lib/zookeeper/skills'

it('completes an editable reference and reads its instructions only on send', async () => {
  const read = vi.fn(async () => 'Use metric units.')
  const send = vi.fn()
  const skills = skillBehavior(['metric'], {
    read,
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

it('offers a project skill locally without reading it or changing what Enter sends', async () => {
  const read = vi.fn(async () => 'Review the design.')
  const send = vi.fn()
  const score = vi.fn(async () => [0.1, 0.94])
  const skills = skillBehavior(
    ['metric'],
    { read },
    { names: ['manufacturing-review'], directory: { read } }
  )
  const text = 'Review this part for manufacturing'
  render(
    <Composer
      label="Chat"
      surface="conversation"
      search={{ score }}
      behaviors={[skills]}
      initialText={text}
      onSubmit={send}
    />
  )
  const input = screen.getByRole('textbox')
  act(() => input.focus())
  const suggestion = await screen.findByRole('option', {
    name: 'Use $project:manufacturing-review',
  })
  expect(score).toHaveBeenCalledWith(text, [
    ['metric'],
    ['manufacturing review'],
  ])
  expect(suggestion).toHaveAttribute('aria-selected', 'false')
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(send).toHaveBeenCalledWith(text))
  expect(read).not.toHaveBeenCalled()
})

it('inserts an editable skill only after selection and expands it on the next send', async () => {
  const read = vi.fn(async () => 'Check clearances.')
  const send = vi.fn()
  const skills = skillBehavior(['tolerance-check'], { read })
  render(
    <Composer
      label="Chat"
      surface="conversation"
      search={{ score: async () => [0.93] }}
      behaviors={[skills]}
      initialText="Check tolerances"
      onSubmit={send}
    />
  )
  const input = screen.getByRole('textbox')
  act(() => input.focus())
  const suggestion = await screen.findByRole('option', {
    name: 'Use $tolerance-check',
  })
  await act(async () => fireEvent.click(suggestion))
  expect(input.querySelector('.cm-composer-chip')).toHaveTextContent(
    '$tolerance-check'
  )
  expect(read).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      'Check tolerances $tolerance-check \n\nInstructions for $tolerance-check:\nCheck clearances.'
    )
  )
})

it('stays quiet when personal and project skills are equally relevant', async () => {
  const directory = { read: vi.fn() }
  const skills = skillBehavior(['review'], directory, {
    names: ['review'],
    directory,
  })
  const score = vi.fn(async () => [0.92, 0.92])
  render(
    <Composer
      label="Chat"
      surface="conversation"
      search={{ score }}
      behaviors={[skills]}
      initialText="Review the design"
      onSubmit={vi.fn()}
    />
  )
  act(() => screen.getByRole('textbox').focus())
  await waitFor(() => expect(score).toHaveBeenCalledOnce())
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(directory.read).not.toHaveBeenCalled()
})
