import { EditorView } from '@codemirror/view'
import { act } from '@testing-library/react'
vi.mock('@src/lib/boot', () => ({ useApp: () => ({}) }))
function enter(element: HTMLElement, insert: string) {
  const editor = EditorView.findFromDOM(element)!
  act(() =>
    editor.dispatch({
      changes: { from: 0, insert },
      selection: { anchor: insert.length },
    })
  )
}
import type { KclManager } from '@src/lang/KclManager'
import { ConversationQuestionPreview } from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import { HomeProjectConversations } from '@src/lib/zookeeper/components/HomeProjectConversations'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

it('keeps project cards free of prompt inputs and opens completed conversations', () => {
  const open = vi.fn()
  const items: ReturnType<ZookeeperHomeService['conversationsFor']> = [
    {
      id: 'task',
      label: 'Make a bracket',
      summaryLoading: false,
      status: 'complete',
      preparing: false,
      queuedPromptCount: 0,
      updatedAt: 1,
    },
  ]
  const service: ZookeeperHomeService = {
    watchProject: vi.fn(),
    conversationsFor: () => [],
    isPreviewLoading: () => false,
    cancelConversation: vi.fn(),
    runConversationAction: vi.fn(),
    selectConversation: vi.fn(),
    setPaneOpen: vi.fn(),
  }

  const card = (service: ZookeeperHomeService) => (
    <HomeProjectConversations
      project={{
        id: 'bracket',
        name: 'Bracket',
        source: 'local',
        status: 'local',
        readWriteAccess: true,
      }}
      service={service}
      getEditor={() => ({}) as KclManager}
      onOpen={open}
    />
  )
  const { rerender } = render(card(service))
  expect(screen.queryByRole('textbox')).toBeNull()
  rerender(card({ ...service, conversationsFor: () => items }))
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('button', { name: /Next task/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Done for Bracket' }))
  expect(open).toHaveBeenCalledWith('task')
})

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
  enter(prompt, '20 mm')
  fireEvent.keyDown(prompt, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(prompt, { key: 'Enter', isComposing: true })
  expect(reply).not.toHaveBeenCalled()

  fireEvent.keyDown(prompt, { key: 'Enter' })
  expect(reply.mock.calls).toEqual([['20 mm']])
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
})
