import { signal } from '@preact/signals-core'
import type { Project } from '@src/lib/project'
import { ZookeeperProjectDrawer } from '@src/lib/zookeeper/components/ZookeeperProjectDrawer'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

const registry = vi.hoisted(() => ({
  observe: vi.fn(),
  optional: vi.fn(),
  required: vi.fn(),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry, fileOperations: { readFile: vi.fn() } }),
}))

afterEach(() => window.localStorage.clear())

const project: Project = {
  name: 'bracket',
  title: 'Bracket',
  path: '/projects/bracket',
  default_file: '/projects/bracket/main.kcl',
  kcl_file_count: 1,
  directory_count: 0,
  metadata: null,
  children: [],
  readWriteAccess: true,
}

const entry: HomeProjectEntry = {
  id: 'bracket',
  name: project.name,
  title: project.title,
  localProjectPath: project.path,
  source: 'local',
  status: 'local',
  readWriteAccess: true,
  thumbnail: { type: 'remote', url: 'https://example.com/bracket.png' },
}

const historyProject: HomeProjectEntry = {
  ...entry,
  id: 'history',
  name: 'History',
  title: 'History',
  localProjectPath: '/projects/history',
}

it.each([
  { libraryEntries: [entry], state: 'after the library lists it' },
  { libraryEntries: [], state: 'before the library lists it' },
])(
  'toggles Zookeeper without expanding the drawer $state',
  async ({ libraryEntries }) => {
    registry.required.mockReturnValue({})
    const projects = signal([historyProject, ...libraryEntries])
    const currentProject = signal(project)
    registry.observe.mockReturnValue(projects)
    const open = signal(false)
    const setPaneOpen = vi.fn((nextOpen: boolean) => {
      open.value = nextOpen
    })
    const selectConversation = vi.fn()
    const home: ZookeeperHomeService = {
      conversationsFor: (project) =>
        project.id === historyProject.id
          ? [
              {
                id: 'previous-chat',
                label: 'Previous chat',
                status: 'complete',
                summaryLoading: false,
                preparing: false,
                queuedPromptCount: 0,
                updatedAt: 1,
              },
            ]
          : [],
      cancelConversation: vi.fn(),
      runConversationAction: vi.fn(),
      selectConversation,
      setPaneOpen,
    }

    render(
      <ZookeeperProjectDrawer
        paneToggle={null}
        activeId={signal(undefined)}
        currentProject={currentProject}
        projectModificationTimes={signal(new Map())}
        home={home}
        open={open}
        openProject={vi.fn()}
        selectedKey={signal(undefined)}
      />
    )

    const thumbnail = screen.getByRole('button', {
      name: 'New chat in Bracket',
    })
    expect(thumbnail).toHaveClass('bg-chat')
    expect(within(thumbnail).getByText('New chat')).toBeVisible()
    expect(within(thumbnail).queryByRole('img')).not.toBeInTheDocument()

    const historyAction = () =>
      screen.queryByRole('button', { name: 'New chat in History' })
    fireEvent.mouseEnter(thumbnail)
    expect(historyAction()).not.toBeInTheDocument()
    act(() => thumbnail.focus())
    expect(historyAction()).not.toBeInTheDocument()

    if (!libraryEntries.length) {
      act(() => {
        projects.value = [historyProject, entry]
      })
      expect(thumbnail).toHaveFocus()
    }

    fireEvent.click(thumbnail)
    expect(open.value).toBe(true)
    await waitFor(() =>
      expect(thumbnail).toHaveAttribute('aria-pressed', 'true')
    )
    expect(thumbnail).not.toHaveClass('bg-chat')
    expect(historyAction()).not.toBeInTheDocument()

    fireEvent.click(thumbnail)
    expect(open.value).toBe(false)
    await waitFor(() =>
      expect(thumbnail).toHaveAttribute('aria-pressed', 'false')
    )
    expect(thumbnail).toHaveClass('bg-chat')
    expect(selectConversation).not.toHaveBeenCalled()

    fireEvent.focus(screen.getByRole('button', { name: 'Open History' }))
    expect(historyAction()).toBeVisible()
  }
)

function chatHistory(hasMore: boolean, loadMore = vi.fn()) {
  return {
    hasMore: signal(hasMore),
    loading: signal(false),
    loadMore,
    discovering: signal(false),
    observeProjects: vi.fn(() => vi.fn()),
  }
}

function drawerHome(
  conversationsFor: ZookeeperHomeService['conversationsFor']
): ZookeeperHomeService {
  return {
    conversationsFor,
    cancelConversation: vi.fn(),
    runConversationAction: vi.fn(),
    selectConversation: vi.fn(),
    setPaneOpen: vi.fn(),
  }
}

function summary(id: string, label: string) {
  return {
    id,
    label,
    status: 'complete',
    summaryLoading: false,
    preparing: false,
    queuedPromptCount: 0,
    updatedAt: 1,
  } as const
}

function renderHistory(
  conversationsFor: ZookeeperHomeService['conversationsFor']
) {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([historyProject]))
  const openProject = vi.fn(async () => {})
  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(undefined)}
      projectModificationTimes={signal(new Map())}
      home={drawerHome(conversationsFor)}
      open={signal(false)}
      openProject={openProject}
      selectedKey={signal(undefined)}
    />
  )
  return openProject
}

it('collapses on outside blur when More disappears without a mouseleave', async () => {
  renderHistory(() => [
    summary('one', 'First'),
    summary('two', 'Second'),
    summary('three', 'Third'),
    {
      ...summary('four', 'Fourth'),
      status: 'question',
      question: 'Which face?',
    },
  ])
  fireEvent.focus(screen.getByRole('button', { name: 'Open History' }))
  const more = screen.getByRole('button', { name: /More conversations/ })
  fireEvent.mouseEnter(more)
  fireEvent.click(more)
  const fourth = screen.getByRole('button', { name: /History: Fourth/ })
  expect(fourth).toHaveFocus()
  expect(screen.getByRole('dialog')).toBeVisible()

  act(() => fourth.blur())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.queryByText('New chat')).toBeNull()
})

it('opens saved chats from the sidebar without an active project', () => {
  const openProject = renderHistory(() => [summary('saved', 'Saved prompt')])
  expect(
    screen.getByRole('button', { name: 'Hide project chats' })
  ).toBeVisible()
  fireEvent.focus(screen.getByRole('button', { name: 'Open History' }))
  fireEvent.click(screen.getByRole('button', { name: /History: Saved prompt/ }))
  expect(openProject).toHaveBeenCalledExactlyOnceWith(historyProject, 'saved')
})

it('focuses the first hidden chat after More when a question is pinned', () => {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([historyProject]))
  const home = drawerHome(() => [
    summary('chat-1', 'First chat'),
    summary('chat-2', 'Second chat'),
    summary('chat-3', 'Third chat'),
    {
      ...summary('chat-4', 'Fourth chat'),
      status: 'question',
      question: 'Which face?',
    },
  ])

  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(undefined)}
      projectModificationTimes={signal(new Map())}
      history={{
        hasMore: signal(false),
        loading: signal(false),
        loadMore: vi.fn(),
      }}
      home={home}
      open={signal(false)}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )

  // Happy DOM needs hex escapes for quotes in the preview's attribute selector.
  const css = CSS
  vi.stubGlobal('CSS', {
    escape: (key: string) => css.escape(key).replaceAll('\\"', '\\22 '),
  })
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Open History' }))
  } finally {
    vi.unstubAllGlobals()
  }

  expect(screen.getByText('First chat')).toBeVisible()
  expect(screen.getByText('Second chat')).toBeVisible()
  expect(screen.queryByText('Third chat')).toBeNull()
  expect(screen.getByText('Fourth chat')).toBeVisible()

  fireEvent.click(
    screen.getByRole('button', { name: 'More conversations in History' })
  )
  expect(
    screen.getByRole('button', { name: /History: Third chat/ })
  ).toHaveFocus()
})

it('expands only the loaded chats with the project row’s More button', () => {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([entry, historyProject]))
  const loadMore = vi.fn(async () => undefined)
  const home = drawerHome(({ id }) =>
    id === historyProject.id
      ? [
          summary('chat-1', 'First chat'),
          summary('chat-2', 'Second chat'),
          summary('chat-3', 'Third chat'),
          summary('chat-4', 'Fourth chat'),
        ]
      : [summary('chat-5', 'Bracket chat')]
  )

  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(project)}
      projectModificationTimes={signal(new Map())}
      home={{ ...home, history: chatHistory(true, loadMore) }}
      open={signal(false)}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )

  fireEvent.focus(screen.getByRole('button', { name: 'Open History' }))
  const history = screen.getByRole('group', { name: 'History conversations' })
  const more = () =>
    within(history).getByRole('button', {
      name: 'More conversations in History',
    })
  expect(more()).toHaveTextContent(/^More$/)
  expect(more().parentElement?.lastElementChild).toBe(more())
  expect(
    screen.queryByRole('button', { name: 'More conversations in Bracket' })
  ).toBeNull()
  expect(screen.queryByRole('button', { name: 'More projects' })).toBeNull()
  expect(screen.queryByText('Fourth chat')).toBeNull()

  fireEvent.click(more())
  expect(screen.getByText('Fourth chat')).toBeVisible()
  expect(loadMore).not.toHaveBeenCalled()

  expect(
    within(history).queryByRole('button', {
      name: 'More conversations in History',
    })
  ).toBeNull()
})

it('keeps the drawer open while tabbing between chats until focus leaves', async () => {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([historyProject]))
  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(undefined)}
      projectModificationTimes={signal(new Map())}
      home={drawerHome(() => [
        summary('one', 'First'),
        summary('two', 'Second'),
      ])}
      open={signal(false)}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )

  const user = userEvent.setup()
  act(() => screen.getByRole('button', { name: 'Open History' }).focus())
  await user.tab()
  expect(screen.getByRole('button', { name: /History: First/ })).toHaveFocus()
  await user.tab()
  await user.tab()
  const second = () => screen.queryByRole('button', { name: /History: Second/ })
  expect(second()).toHaveFocus()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
  expect(second()).toHaveFocus()

  act(() => second()?.blur())
  expect(second()).toBeNull()
})

it('shows project More at the bottom only when another project has conversations', () => {
  registry.required.mockReturnValue({})
  const eligible = Array.from(
    { length: 21 },
    (_, index): HomeProjectEntry => ({
      ...historyProject,
      id: `project-${index}`,
      title: `Project ${index}`,
      localProjectPath: `/projects/project-${index}`,
      modified: 30 - index,
    })
  )
  const empty = { ...historyProject, id: 'empty', title: 'Empty', modified: 31 }
  registry.observe.mockReturnValue(signal([entry, empty, ...eligible]))
  const loadMore = vi.fn()
  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(project)}
      projectModificationTimes={signal(new Map())}
      home={{
        ...drawerHome(({ id }) =>
          id.startsWith('project-') ? [summary(id, 'Project chat')] : []
        ),
        history: chatHistory(false, loadMore),
      }}
      open={signal(false)}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )

  const drawer = screen.getByRole('complementary', { name: 'Project drawer' })
  const more = within(drawer).getByRole('button', { name: 'More projects' })
  expect(more).toHaveTextContent(/^More$/)
  expect(more.parentElement?.parentElement?.lastElementChild).toBe(
    more.parentElement
  )
  expect(
    within(drawer).queryByRole('group', { name: 'Empty conversations' })
  ).toBeNull()
  expect(
    within(drawer).queryByRole('group', { name: 'Project 20 conversations' })
  ).toBeNull()
  expect(
    within(drawer).getByRole('group', { name: 'Bracket conversations' })
  ).toBeVisible()

  fireEvent.click(more)

  expect(
    within(drawer).getByRole('group', { name: 'Project 20 conversations' })
  ).toBeVisible()
  expect(
    within(drawer).queryByRole('button', { name: 'More projects' })
  ).toBeNull()
  expect(loadMore).not.toHaveBeenCalled()
})

it('loads older chats even when their project has no drawer row yet', async () => {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([entry, historyProject]))
  const olderChat = signal(false)
  const hasMore = signal(true)
  const loading = signal(true)
  const loadMore = vi.fn(async () => {
    olderChat.value = true
    hasMore.value = false
    return undefined
  })
  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(project)}
      projectModificationTimes={signal(new Map())}
      home={{
        ...drawerHome(({ id }) => {
          if (id === entry.id) return [summary('bracket-chat', 'Bracket chat')]
          return olderChat.value ? [summary('older-chat', 'Older chat')] : []
        }),
        history: { ...chatHistory(true), hasMore, loading, loadMore },
      }}
      open={signal(false)}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )

  fireEvent.focus(screen.getByRole('button', { name: 'Open Bracket' }))
  expect(
    screen.queryByRole('button', { name: 'More conversations in Bracket' })
  ).toBeNull()
  expect(
    screen.queryByRole('group', { name: 'History conversations' })
  ).toBeNull()

  const loadOlder = screen.getByRole('button', { name: 'Load older chats' })
  expect(loadOlder).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(loadOlder)
  expect(loadMore).not.toHaveBeenCalled()

  await act(async () => {
    loading.value = false
  })
  fireEvent.click(loadOlder)

  expect(
    screen.getByRole('group', { name: 'History conversations' })
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Load older chats' })).toBeNull()
})

it.each(['question', 'complete'] as const)(
  'keeps the focused reply when the pointer leaves the popup (%s)',
  async (status) => {
    registry.required.mockReturnValue({})
    registry.observe.mockReturnValue(signal([historyProject]))
    const home = drawerHome(() => [
      {
        ...summary('saved', 'Thickness'),
        status,
        question: status === 'question' ? 'How thick?' : undefined,
      },
    ])
    const runConversationAction = vi.fn(async () => undefined)
    home.runConversationAction = runConversationAction
    render(
      <ZookeeperProjectDrawer
        paneToggle={null}
        activeId={signal(undefined)}
        currentProject={signal(undefined)}
        projectModificationTimes={signal(new Map())}
        home={home}
        open={signal(false)}
        openProject={vi.fn()}
        selectedKey={signal(undefined)}
      />
    )

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Open History' }))
    if (status === 'complete') {
      fireEvent.click(
        screen.getByRole('button', { name: 'Reply to Thickness' })
      )
    }
    const reply = screen.getByRole('textbox', { name: 'Reply to Zookeeper' })
    act(() => reply.focus())
    fireEvent.change(reply, { target: { value: 'Use 3' } })
    vi.useFakeTimers()
    try {
      fireEvent.mouseLeave(reply)
      act(() => {
        vi.runOnlyPendingTimers()
      })
      expect(reply).toHaveFocus()
      expect(reply).toHaveValue('Use 3')
    } finally {
      vi.useRealTimers()
    }

    fireEvent.change(reply, { target: { value: 'Use 3 mm' } })
    fireEvent.keyDown(reply, { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(runConversationAction).toHaveBeenCalledExactlyOnceWith(
      historyProject,
      'saved',
      expect.any(Function),
      { type: 'prompt', prompt: 'Use 3 mm' }
    )
    expect(
      screen.queryByRole('button', { name: 'New chat in History' })
    ).toBeNull()
  }
)

it('switches question previews on hover until the reply has focus', () => {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([historyProject]))
  const home = drawerHome(() => [
    {
      ...summary('width', 'Width'),
      status: 'question',
      question: 'How wide?',
    },
    {
      ...summary('thickness', 'Thickness'),
      status: 'question',
      question: 'How thick?',
    },
  ])
  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      activeId={signal(undefined)}
      currentProject={signal(undefined)}
      projectModificationTimes={signal(new Map())}
      home={home}
      open={signal(false)}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )

  fireEvent.focus(screen.getByRole('button', { name: 'Open History' }))
  const width = screen.getByRole('button', { name: /History: Width/ })
  act(() => width.focus())
  expect(screen.getByText('How wide?')).toBeVisible()
  fireEvent.mouseEnter(
    screen.getByRole('button', { name: /History: Thickness/ })
  )
  expect(screen.getByText('How thick?')).toBeVisible()

  const reply = screen.getByRole('textbox', { name: 'Reply to Zookeeper' })
  act(() => reply.focus())
  fireEvent.change(reply, { target: { value: 'Use 3' } })
  fireEvent.mouseEnter(width)
  expect(reply).toHaveFocus()
  expect(reply).toHaveValue('Use 3')
  expect(screen.getByText('How thick?')).toBeVisible()

  fireEvent.click(screen.getByRole('button', { name: 'Reply to Width' }))
  expect(
    screen.getByRole('dialog', { name: 'Conversation from History' })
  ).toBeVisible()
})

it('remembers hidden projects and keeps the chat pane available', () => {
  registry.required.mockReturnValue({})
  registry.observe.mockReturnValue(signal([entry, historyProject]))
  const open = signal(true)
  const discovery = chatHistory(true)
  const stop = vi.fn()
  discovery.observeProjects.mockReturnValueOnce(stop)
  const home: ZookeeperHomeService = {
    history: discovery,
    conversationsFor: (project) =>
      project.id === historyProject.id
        ? [
            {
              id: 'pending-chat',
              label: 'Pending chat',
              status: 'question',
              question: 'Which face?',
              summaryLoading: false,
              preparing: false,
              queuedPromptCount: 0,
              updatedAt: 1,
            },
          ]
        : [],
    cancelConversation: vi.fn(),
    runConversationAction: vi.fn(),
    selectConversation: vi.fn(),
    setPaneOpen: vi.fn(),
  }
  const drawer = (
    <ZookeeperProjectDrawer
      paneToggle={
        <button type="button" onClick={() => (open.value = !open.value)}>
          Zookeeper
        </button>
      }
      activeId={signal(undefined)}
      currentProject={signal(project)}
      projectModificationTimes={signal(new Map())}
      home={home}
      open={open}
      openProject={vi.fn()}
      selectedKey={signal(undefined)}
    />
  )
  const { unmount } = render(drawer)
  const history = () => screen.queryByRole('button', { name: 'Open History' })
  const loadOlder = () =>
    screen.queryByRole('button', { name: 'Load older chats' })
  const preview = () =>
    screen.queryByRole('dialog', { name: 'Question from History' })
  fireEvent.mouseEnter(screen.getByRole('button', { name: 'Open History' }))
  expect(preview()).toBeVisible()

  const hide = screen.getByRole('button', { name: 'Hide project chats' })
  fireEvent.click(hide)
  expect(stop).toHaveBeenCalledOnce()
  expect(hide).toHaveAttribute('aria-expanded', 'false')
  expect(history()).not.toBeInTheDocument()
  expect(loadOlder()).not.toBeInTheDocument()
  expect(preview()).not.toBeInTheDocument()
  expect(open.value).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Zookeeper' }))
  expect(open.value).toBe(false)

  unmount()
  render(drawer)
  expect(history()).not.toBeInTheDocument()
  expect(loadOlder()).not.toBeInTheDocument()
  const show = screen.getByRole('button', { name: 'Show project chats' })
  fireEvent.click(show)
  expect(discovery.observeProjects).toHaveBeenCalledTimes(2)
  expect(show).toHaveAttribute('aria-expanded', 'true')
  expect(history()).toBeVisible()
  expect(loadOlder()).toBeVisible()
  expect(preview()).not.toBeInTheDocument()
  expect(open.value).toBe(false)
})
