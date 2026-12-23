import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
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

const account = signal('alice')

afterEach(() => {
  cleanup()
  localStorage.clear()
})

it('clears unsaved settings and closes a proposal when accounts change', async () => {
  const user = userEvent.setup()
  const active = signal<string | undefined>('alice')
  const settings = () => (
    <>
      <ModalContainer enterTimeout={0} exitTimeout={0} />
      <ZookeeperSettings accountId={active.value} />
    </>
  )
  const { rerender } = render(settings())
  const mode = await screen.findByRole('combobox', { name: 'System prompt' })
  await user.selectOptions(mode, 'append')
  await user.type(
    screen.getByRole('textbox', { name: 'Personal instructions' }),
    'Alice only'
  )
  const pending = proposePersonalInstructions(
    active,
    'Also private',
    confirmInstructionChange,
    () => true
  )
  await screen.findByRole('dialog', { name: 'Review personal instructions' })
  act(() => {
    active.value = 'bob'
    rerender(settings())
  })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(await pending).toBeInstanceOf(Error)
  const newMode = await screen.findByRole('combobox', { name: 'System prompt' })
  expect(newMode).toHaveValue('default')
  await user.selectOptions(newMode, 'append')
  expect(
    screen.getByRole('textbox', { name: 'Personal instructions' })
  ).toHaveValue('')
})

it('discards a pending save even if the same account signs back in', async () => {
  await proposePersonalInstructions(
    account,
    'Saved text',
    () => true,
    () => true
  )
  const { rerender } = render(<ZookeeperSettings accountId="alice" />)
  const field = await screen.findByRole('textbox', {
    name: 'Personal instructions',
  })
  fireEvent.change(field, { target: { value: 'Pending edit' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save instructions' }))
  rerender(<ZookeeperSettings accountId={undefined} />)
  expect(
    screen.getByText('Sign in to manage personal Zookeeper instructions.')
  ).toBeVisible()
  expect(screen.queryByRole('combobox')).toBeNull()
  rerender(<ZookeeperSettings accountId="alice" />)
  expect(
    await screen.findByRole('textbox', { name: 'Personal instructions' })
  ).toHaveValue('Saved text')
  expect((await getApplicationInstructions(account)).personalText).toBe(
    'Saved text'
  )
})

it('shows the default and lets users disable personal instructions without losing their edits', async () => {
  const user = userEvent.setup()
  render(<ZookeeperSettings accountId={account.value} />)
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
  expect((await getApplicationInstructions(account)).personalText).toBe(
    'Use metric units.'
  )
  await user.selectOptions(mode, 'default')
  await user.click(screen.getByRole('button', { name: 'Save instructions' }))
  expect(
    (await getApplicationInstructions(account)).personalText
  ).toBeUndefined()
  await user.selectOptions(mode, 'replace')
  expect(
    screen.getByRole('textbox', { name: 'Personal instructions' })
  ).toHaveValue('Use metric units.')
  await user.click(
    screen.getByRole('checkbox', { name: /allow proactive workspace changes/i })
  )
  expect((await getApplicationInstructions(account)).proactive).toBe(false)
})

it('shows external edits while Settings is open and protects an unsaved draft if the file changes', async () => {
  const user = userEvent.setup()
  await proposePersonalInstructions(
    account,
    'Prefer M3.',
    () => true,
    () => true
  )
  render(<ZookeeperSettings accountId={account.value} />)
  const field = await screen.findByRole('textbox', {
    name: 'Personal instructions',
  })
  await act(async () => {
    await proposePersonalInstructions(
      account,
      'Prefer M4.',
      () => true,
      () => true
    )
  })
  expect(field).toHaveValue('Prefer M4.')
  await user.type(field, ' Local draft.')
  await act(async () => {
    await proposePersonalInstructions(
      account,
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
  localStorage.removeItem('zds.zookeeper.user.alice.zookeeper.md')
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
    proposePersonalInstructions(
      account,
      text,
      confirmInstructionChange,
      () => true
    )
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
  expect((await getApplicationInstructions(account)).mode).toBe('default')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await declined).toBeInstanceOf(Error)
  expect((await getApplicationInstructions(account)).mode).toBe('default')
  const approved = propose()
  await user.click(
    await screen.findByRole('button', { name: 'Save instructions' })
  )
  expect(await approved).toBeUndefined()
  expect((await getApplicationInstructions(account)).personalText).toBe(text)
})
