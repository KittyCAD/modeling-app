import type { KclManager } from '@src/lang/KclManager'
import { HomeProjectConversations } from '@src/lib/zookeeper/components/HomeProjectConversations'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import type { ProjectConversationSummary } from '@src/lib/zookeeper/registry/projectConversations'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const project: HomeProjectEntry = {
  id: 'bracket',
  name: 'Bracket',
  source: 'local',
  status: 'local',
  localProjectPath: '/projects/bracket',
  readWriteAccess: true,
}

function renderCardConversation(status: ProjectConversationSummary['status']) {
  const editor = {} as KclManager
  const onStart = vi.fn()
  const cancelConversation = vi.fn()
  const runConversationAction = vi
    .fn<ZookeeperHomeService['runConversationAction']>()
    .mockResolvedValue(undefined)
  const service: ZookeeperHomeService = {
    watchProject: () => () => {},
    conversationsFor: () => [
      {
        id: 'chat',
        label: 'Make a bracket',
        status,
        question:
          status === 'question' ? 'How wide should the bracket be?' : undefined,
        preparing: false,
        queuedPromptCount: 0,
        updatedAt: 1,
      },
    ],
    cancelConversation,
    runConversationAction,
    selectConversation: vi.fn(),
    setPaneOpen: vi.fn(),
  }

  render(
    <HomeProjectConversations
      project={project}
      service={service}
      editor={editor}
      onOpen={vi.fn()}
      onStart={onStart}
      disabled={false}
    />
  )

  return { editor, onStart, runConversationAction, cancelConversation }
}

it.each([
  ['working', 'Working...'],
  ['question', 'Question'],
  ['interrupted', 'Interrupted'],
] as const)(
  'shows the %s status in place of the prompt and task input',
  (status, label) => {
    renderCardConversation(status)
    expect(
      screen.getByRole('button', { name: `${label} for Bracket` })
    ).toBeVisible()
    expect(screen.queryByText('Make a bracket')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('textbox', { name: 'Task for Bracket' })
    ).not.toBeInTheDocument()
  }
)

it('keeps queue and cancel controls visible while a conversation is working', async () => {
  const { editor, cancelConversation, runConversationAction } =
    renderCardConversation('working')
  const queue = screen.getByRole('button', { name: 'Queue a task for Bracket' })
  const cancel = screen.getByRole('button', { name: 'Cancel task for Bracket' })
  expect(queue).toBeVisible()
  expect(cancel).toBeVisible()

  fireEvent.click(queue)
  const composer = screen.getByRole('textbox', { name: 'Reply to Zookeeper' })
  expect(queue).toBeVisible()
  expect(cancel).toBeVisible()
  fireEvent.change(composer, { target: { value: 'Add a second hole' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(runConversationAction).toHaveBeenCalledWith(project, 'chat', editor, {
    type: 'prompt',
    prompt: 'Add a second hole',
  })
  await waitFor(() => expect(composer).not.toBeInTheDocument())
  fireEvent.click(cancel)
  expect(cancelConversation).toHaveBeenCalledWith(project, 'chat')
})

it('shows Done until Next opens a task for the existing conversation', async () => {
  const { editor, onStart, runConversationAction } =
    renderCardConversation('complete')
  expect(screen.getByRole('button', { name: 'Done for Bracket' })).toBeVisible()
  expect(
    screen.queryByRole('textbox', { name: 'Task for Bracket' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Next task for Bracket' }))
  const task = screen.getByRole('textbox', { name: 'Task for Bracket' })
  expect(task).toHaveAttribute('placeholder', 'Task')
  expect(task).toHaveFocus()
  fireEvent.change(task, { target: { value: '  Add a fillet  ' } })
  fireEvent.click(
    screen.getByRole('button', { name: 'Send prompt to Bracket' })
  )
  expect(runConversationAction).toHaveBeenCalledWith(project, 'chat', editor, {
    type: 'prompt',
    prompt: 'Add a fillet',
  })
  expect(onStart).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Done for Bracket' })
    ).toBeVisible()
  )
})
