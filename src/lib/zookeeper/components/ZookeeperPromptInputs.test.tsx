import { ZookeeperExtraInputs } from '@src/lib/zookeeper/components/ZookeeperConversation'
import { ConversationQuestionPreview } from '@src/lib/zookeeper/components/ConversationQuestionPreview'
import { completedConversationState } from '@src/lib/zookeeper/conversationStatus'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/boot', () => ({ useApp: vi.fn() }))

it.each([
  'Which thickness?\r\n1. 2 mm\r\n2. 4 mm\r\n3. 6 mm',
  'Which thickness?\r1. 2 mm\r2. 4 mm\r3. 6 mm',
  'Which thickness?\n1. 2 mm\r2. 4 mm\r3. 6 mm',
])('shows drawer reply choices in order for %j', (response) => {
  const state = completedConversationState(response)
  expect(state).toEqual({ status: 'question', question: response })

  render(
    <ConversationQuestionPreview
      projectName="Bracket"
      anchor={document.createElement('button')}
      question={state.question}
      onReply={vi.fn()}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onDismiss={vi.fn()}
    />
  )

  const choices = screen.getAllByRole('button', { name: /mm$/ })
  expect(choices.map((button) => button.textContent)).toEqual([
    '2 mm',
    '4 mm',
    '6 mm',
  ])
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
  fireEvent.change(prompt, { target: { value: '20 mm' } })
  fireEvent.keyDown(prompt, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(prompt, { key: 'Enter', isComposing: true })
  expect(reply).not.toHaveBeenCalled()

  fireEvent.keyDown(prompt, { key: 'Enter' })
  expect(reply.mock.calls).toEqual([['20 mm']])
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
})

it('keeps drawer choices in order and sends the fifth reply once', async () => {
  const materials = ['Aluminum', 'Brass', 'Copper', 'Steel', 'Titanium']
  const reply = vi.fn(async () => undefined)
  const dismiss = vi.fn()
  render(
    <ConversationQuestionPreview
      projectName="Bracket"
      anchor={document.createElement('button')}
      question={
        'Which material?\n1. Aluminum\n2. Brass\n3. Copper\n4. Steel\n5. Titanium'
      }
      onReply={reply}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onDismiss={dismiss}
    />
  )

  const choices = screen.getAllByRole('button', {
    name: (name) => materials.includes(name),
  })
  expect(choices.map((button) => button.textContent)).toEqual(materials)
  fireEvent.click(choices[4])
  await waitFor(() => expect(dismiss).toHaveBeenCalledOnce())
  expect(reply).toHaveBeenCalledExactlyOnceWith('Titanium')
})

it('skips blank bullets between drawer reply choices', () => {
  render(
    <ConversationQuestionPreview
      projectName="Bracket"
      anchor={document.createElement('button')}
      question={'Which thickness?\n- 2 mm\n-  \n- 4 mm\n- 6 mm\n- 8 mm'}
      onReply={vi.fn()}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onDismiss={vi.fn()}
    />
  )

  expect(screen.queryByRole('button', { name: '' })).toBeNull()
  const choices = screen.getAllByRole('button', { name: /mm$/ })
  expect(choices.map((button) => button.textContent)).toEqual([
    '2 mm',
    '4 mm',
    '6 mm',
    '8 mm',
  ])
})

it('shows Snapshot and Zoodle in the Home composer only while capture is available', () => {
  const onAnnotateScreenshot = vi.fn()
  const onCaptureScreenshot = vi.fn()
  const props = {
    onAnnotateScreenshot,
    onAttachFiles: vi.fn(),
    onCaptureScreenshot,
    onSetMode: vi.fn(),
  }
  const composer = { autoFocus: false, home: true }
  const { rerender } = render(
    <ZookeeperExtraInputs {...props} composer={composer} />
  )
  const snapshot = () =>
    screen.queryByRole('button', { name: 'Capture viewport screenshot' })
  const zoodle = () => screen.queryByRole('button', { name: 'Zoodle' })
  expect(snapshot()).toBeNull()
  expect(zoodle()).toBeNull()

  rerender(
    <ZookeeperExtraInputs
      {...props}
      composer={{
        ...composer,
        previewCapture: {
          target: document.createElement('div'),
          capture: () => 'preview screenshot',
        },
      }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Zoodle' }))
  fireEvent.click(
    screen.getByRole('button', { name: 'Capture viewport screenshot' })
  )
  expect(onAnnotateScreenshot).toHaveBeenCalledOnce()
  expect(onCaptureScreenshot).toHaveBeenCalledOnce()

  rerender(<ZookeeperExtraInputs {...props} composer={composer} />)
  expect(snapshot()).toBeNull()
  expect(zoodle()).toBeNull()
})

it('picks the clicked Modeling pane and skips the picker for one pane', async () => {
  const onAnnotateScreenshot = vi.fn()
  const viewports = ['left', 'right'].map((id, index) => ({
    id,
    label: `Modeling pane ${index + 1}`,
    target: document.createElement('div'),
    capture: vi.fn(),
  }))
  const props = {
    onAnnotateScreenshot,
    onAttachFiles: vi.fn(),
    onCaptureScreenshot: vi.fn(),
    onSetMode: vi.fn(),
  }
  const composer = { autoFocus: false, zoodleViewports: viewports }
  const { rerender } = render(
    <ZookeeperExtraInputs {...props} composer={composer} />
  )

  const zoodle = screen.getByRole('button', { name: 'Zoodle' })
  vi.spyOn(viewports[1].target, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(480, 60, 300, 240)
  )
  fireEvent.click(zoodle)
  const rightPane = await screen.findByRole('button', {
    name: 'Annotate Modeling pane 2',
  })
  expect(rightPane.style.left).toBe('480px')
  expect(rightPane.style.width).toBe('300px')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(onAnnotateScreenshot).not.toHaveBeenCalled()

  fireEvent.click(zoodle)
  const reopened = await screen.findByRole('dialog')
  await waitFor(() => expect(document.activeElement).toBe(reopened))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Annotate Modeling pane 2' })
  )
  expect(onAnnotateScreenshot).toHaveBeenCalledWith(viewports[1])
  expect(screen.queryByRole('dialog')).toBeNull()

  fireEvent.click(zoodle)
  await screen.findByRole('dialog')
  rerender(
    <ZookeeperExtraInputs
      {...props}
      composer={{ ...composer, zoodleViewports: viewports.slice(0, 1) }}
    />
  )
  fireEvent.click(screen.getByRole('button', { name: 'Zoodle' }))
  expect(onAnnotateScreenshot.mock.calls).toEqual([[viewports[1]], []])
  expect(screen.queryByRole('dialog')).toBeNull()
})
