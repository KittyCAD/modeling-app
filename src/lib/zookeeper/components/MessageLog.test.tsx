import { expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { conversation } from '@src/lib/zookeeper/conversation'
import { MessageLog } from '@src/lib/zookeeper/components/MessageLog'

vi.mock('@src/lib/zookeeper/components/ReplyResults', () => ({
  ReplyResults: () => <div>Earlier activity</div>,
}))

it('anchors the prompt below an answer that gains earlier activity on prepend', async () => {
  const chat = conversation({
    connect: vi.fn(),
    begin: vi.fn(),
    apply: vi.fn(),
    capture: vi.fn(),
    remember: vi.fn(),
  })
  const height = vi
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'log') return 500
      if (!this.hasAttribute('data-index')) return 0
      if (this.textContent?.includes('Earlier activity')) return 104
      return this.textContent?.includes('Copy reply') ? 80 : 56
    })
  try {
    chat.history.append('assistant', 'Reply')
    chat.history.append('user', 'Keep this prompt visible')
    for (let i = 0; i < 20; i++) chat.history.append('assistant', 'Next')
    render(<MessageLog chat={chat} opening={{} as OpenProjectSession} />)
    const prompt = await screen.findByText('Keep this prompt visible')
    const list = screen.getByRole('log')
    list.scrollTop = 0
    act(() => {
      const rows = chat.messages.peek()
      chat.messages.value = rows.prepend(
        [{ key: 99, role: 'user', text: 'Earlier prompt' }],
        {
          ...rows.row(0),
          results: [{ activity: { kind: 'warning', text: 'warning' } }],
        }
      )
    })
    expect(screen.getByText('Keep this prompt visible')).toBe(prompt)
    expect(list.scrollTop).toBe(56 + 24)
  } finally {
    height.mockRestore()
    chat.dispose()
  }
})
