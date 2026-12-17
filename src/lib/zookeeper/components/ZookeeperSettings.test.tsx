import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import {
  defaultInstructions,
  getApplicationInstructions,
  proposePersonalInstructions,
} from '@src/lib/zookeeper/applicationInstructions'
import ModalContainer from 'react-modal-promise'
import { confirmInstructionChange } from '@src/lib/zookeeper/components/ConfirmInstructionChange'
import { ZookeeperSettings } from '@src/lib/zookeeper/components/ZookeeperSettings'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

it('shows the default and lets users disable personal instructions without losing their edits', async () => {
  const user = userEvent.setup()
  render(<ZookeeperSettings />)
  const mode = await screen.findByRole('combobox', { name: 'System prompt' })
  await user.click(screen.getByText('View default system prompt'))
  expect(screen.getByText(/help the user design/i).textContent).toBe(
    defaultInstructions
  )
  await user.selectOptions(mode, 'append')
  await user.type(
    screen.getByRole('textbox', { name: 'Personal instructions' }),
    'Use metric units.'
  )
  await user.click(screen.getByRole('button', { name: 'Save instructions' }))
  expect((await getApplicationInstructions()).personalText).toBe(
    'Use metric units.'
  )
  await user.selectOptions(mode, 'default')
  await user.click(screen.getByRole('button', { name: 'Save instructions' }))
  expect((await getApplicationInstructions()).personalText).toBeUndefined()
  await user.selectOptions(mode, 'replace')
  expect(
    screen.getByRole('textbox', { name: 'Personal instructions' })
  ).toHaveValue('Use metric units.')
  await user.click(
    screen.getByRole('checkbox', { name: /allow proactive workspace changes/i })
  )
  expect((await getApplicationInstructions()).proactive).toBe(false)
})

it('shows external edits while Settings is open and protects an unsaved draft if the file changes', async () => {
  const user = userEvent.setup()
  await proposePersonalInstructions(
    'Prefer M3.',
    () => true,
    () => true
  )
  render(<ZookeeperSettings />)
  const field = await screen.findByRole('textbox', {
    name: 'Personal instructions',
  })
  await act(async () => {
    await proposePersonalInstructions(
      'Prefer M4.',
      () => true,
      () => true
    )
  })
  expect(field).toHaveValue('Prefer M4.')
  await user.type(field, ' Local draft.')
  await act(async () => {
    await proposePersonalInstructions(
      'Prefer M5.',
      () => true,
      () => true
    )
  })
  await user.click(screen.getByRole('button', { name: 'Save instructions' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /instructions changed/i
  )
  expect(field).toHaveValue('Prefer M4. Local draft.')
  await user.click(screen.getByRole('button', { name: 'Discard edits' }))
  expect(field).toHaveValue('Prefer M5.')
  localStorage.removeItem('zds.zookeeper.zookeeper.md')
  window.dispatchEvent(new Event('storage'))
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent(
      /using the default system prompt/i
    )
  )
})

it('shows the entire proposed change and only saves after approval', async () => {
  const user = userEvent.setup()
  const text = 'Use M3.\n'.repeat(400) + 'Last line.'
  render(<ModalContainer enterTimeout={0} exitTimeout={0} />)
  const propose = () =>
    proposePersonalInstructions(text, confirmInstructionChange, () => true)
  const declined = propose()
  const dialog = await screen.findByRole('dialog', {
    name: 'Review personal instructions',
  })
  expect(dialog).toContainElement(
    screen.getByRole('textbox', { name: 'Proposed personal instructions' })
  )
  expect(
    screen.getByRole('textbox', { name: 'Proposed personal instructions' })
  ).toHaveValue(text)
  expect((await getApplicationInstructions()).mode).toBe('default')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await declined).toBeInstanceOf(Error)
  expect((await getApplicationInstructions()).mode).toBe('default')
  const approved = propose()
  await user.click(
    await screen.findByRole('button', { name: 'Save instructions' })
  )
  expect(await approved).toBeUndefined()
  expect((await getApplicationInstructions()).personalText).toBe(text)
})
