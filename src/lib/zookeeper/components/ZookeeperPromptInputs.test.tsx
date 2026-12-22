import { ConversationQuestionPreview } from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))

it('sends a drawer reply with Enter after text composition finishes', async () => {
  const reply = vi.fn(async () => undefined)
  const dismiss = vi.fn()
  render(
    <ConversationQuestionPreview
      projectName="Bracket"
      anchor={document.createElement('button')}
      question="How wide should it be?"
      onReply={reply}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onDismiss={dismiss}
    />
  )

  const prompt = screen.getByRole('textbox', { name: 'Reply to Zookeeper' })
  fireEvent.change(prompt, { target: { value: '20 mm' } })
  fireEvent.keyDown(prompt, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(prompt, { key: 'Enter', isComposing: true })
  expect(reply).not.toHaveBeenCalled()

  fireEvent.keyDown(prompt, { key: 'Enter' })
  expect(reply.mock.calls).toEqual([['20 mm']])
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
})
