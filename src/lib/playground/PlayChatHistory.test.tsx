import PlayChatHistory from '@src/lib/playground/PlayChatHistory'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

function renderHistory(disabled = false) {
  const keeper = {
    chatId: 'one',
    chatBusy: false,
    chatError: '',
    chats: [
      {
        id: 'one',
        title: 'Catch fish',
        updatedAt: Date.now(),
        archived: false,
      },
      {
        id: 'two',
        title: 'Boat design',
        updatedAt: Date.now(),
        archived: true,
      },
    ],
    openChat: vi.fn(async () => true),
    archiveChat: vi.fn(async () => true),
  }
  const close = vi.fn()
  render(<PlayChatHistory keeper={keeper} close={close} disabled={disabled} />)
  return { keeper, close }
}
const button = (name: string) => screen.getByRole('button', { name })
const tab = (name: string) => screen.getByRole('tab', { name })

it('only closes history when opening a current project chat succeeds', async () => {
  const { keeper, close } = renderHistory()
  expect(screen.queryByText('Boat design')).toBeNull()
  keeper.openChat.mockResolvedValueOnce(false)
  fireEvent.click(button('Open Catch fish'))
  await waitFor(() => expect(keeper.openChat).toHaveBeenCalledWith('one'))
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(button('Open Catch fish'))
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
})

it('lets a player archive and restore without opening an archived chat', async () => {
  const { keeper, close } = renderHistory()
  fireEvent.click(button('Archive Catch fish'))
  expect(keeper.archiveChat).toHaveBeenCalledWith('one', true)
  fireEvent.keyDown(tab('Recent'), { key: 'ArrowRight' })
  expect(screen.queryByText('Catch fish')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Open Boat design' })).toBeNull()
  fireEvent.click(button('Restore Boat design'))
  expect(keeper.archiveChat).toHaveBeenCalledWith('two', false)
  await waitFor(() =>
    expect(tab('Recent').getAttribute('aria-selected')).toBe('true')
  )
  expect(close).not.toHaveBeenCalled()
})

it('disables chat switches and writes during a turn, but keeps the back button available', () => {
  const { keeper, close } = renderHistory(true)
  fireEvent.click(button('Open Catch fish'))
  fireEvent.click(button('Archive Catch fish'))
  expect(keeper.openChat).not.toHaveBeenCalled()
  expect(keeper.archiveChat).not.toHaveBeenCalled()
  fireEvent.click(button('Back to chat'))
  expect(close).toHaveBeenCalledTimes(1)
})
