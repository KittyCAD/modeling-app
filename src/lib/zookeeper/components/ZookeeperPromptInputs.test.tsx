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

it('submits a Home project prompt once when Enter is held down', () => {
  const start = vi.fn()
  const service: ZookeeperHomeService = {
    watchProject: vi.fn(),
    conversationsFor: () => [],
    isPreviewLoading: () => false,
    cancelConversation: vi.fn(),
    runConversationAction: vi.fn(),
    selectConversation: vi.fn(),
    setPaneOpen: vi.fn(),
  }

  render(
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
      onOpen={vi.fn()}
      onStart={start}
      disabled={false}
    />
  )

  const prompt = screen.getByRole('textbox', { name: 'Prompt for Bracket' })
  enter(prompt, '  Make a bracket  ')
  fireEvent.keyDown(prompt, { key: 'Enter' })
  fireEvent.keyDown(prompt, { key: 'Enter', repeat: true })

  expect(start.mock.calls).toEqual([['Make a bracket']])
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
