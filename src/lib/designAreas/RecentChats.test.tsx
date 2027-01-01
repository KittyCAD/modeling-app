import {
  AreaPortal,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Toaster } from 'react-hot-toast'
import type { ChatActivity } from '@src/lib/zookeeper/chatActivity'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import { useChatProject } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
import * as homeTransition from '@src/lib/zookeeper/components/useHomeChatTransition'
import {
  createComposerDrafts,
  firstPromptKey,
} from '@src/lib/zookeeper/composerDrafts'
import { composerDraftService } from '@src/lib/zookeeper/registry/drafts'
import {
  conversationKey,
  projectConnectionsService,
} from '@src/lib/zookeeper/registry/contract'
import { RecentChats } from '@src/lib/designAreas/RecentChats'
import { createChatViewPreference } from '@src/lib/zookeeper/recentChats'
import { computed, signal } from '@preact/signals-core'
import { area, home } from '@src/lib/workspaces/presets'
import {
  createArrangement,
  leaves,
  type Layout,
} from '@src/lib/workspaces/layout'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { useSignals } from '@preact/signals-react/runtime'
import { cloneElement } from 'react'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import * as tabTransition from '@src/lib/workspaces/tabTransition'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import type { Navigate } from '@src/lib/navigation/entry'
import { testNavigation } from '@src/test-setup/navigation'
import {
  homeComposerPrompts,
  createComposerSessions,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/lib/navigation/registry/contract'

vi.mock('@src/lib/zookeeper/components/ProjectZookeeperContext', () => ({
  useChatProject: vi.fn(),
}))
const sessions = createComposerSessions()
const isLoggedIn = signal(true)
const drafts = signal(createComposerDrafts().drafts)
function arrangement(layout: Layout, id = 'home.dashboard') {
  return createArrangement(
    { id, label: 'Home', defaultScope: 'global', defaultVersion: 1, layout },
    undefined,
    { getItem: () => null, setItem: vi.fn() }
  )
}
const chats = [
  { key: 'a', projectName: 'Gear', label: 'Adjust teeth', status: 'idle' },
]
const rows = signal(chats)
const unread = signal(new Set<string>())
const viewPreference = signal(createChatViewPreference())
const history = {
  loadMore: vi.fn(async () => undefined),
  observeProjects: vi.fn(() => vi.fn()),
  discovering: signal(false),
  hasMore: signal(true),
  loading: signal(false),
}
const active = signal(arrangement(home))
const store = createWorkspaceTabs()
const tabs = store.items
const selection = computed(() => ({
  workspace: active.value.definition,
  arrangement: active.value,
}))
const navigate = vi.fn<Navigate>()
const forPath = vi.fn<(path: string) => ChatActivity | undefined>()
const originTabId = vi.fn<() => string | undefined>()
const router = createNavigationService()
router.connect(navigate)
const actions = createTabActions(
  store,
  () => router,
  () => undefined,
  () => undefined
)

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    auth: { isLoggedIn },
    registry: {
      required: () => ({
        rows,
        unread,
        viewPreference,
      }),
      optional: (service: unknown) => {
        if (service === workspaceTabsService)
          return {
            ...actions,
            selection,
            items: tabs,
            activeId: store.activeId,
            beginVisit: store.beginVisit.bind(store),
            requestArea: store.requestArea.bind(store),
          }
        if (service === projectConnectionsService)
          return { forPath, originTabId }
        if (service === homeComposerPrompts) return sessions
        if (service === composerDraftService) return { current: drafts }
        if (service === routerService) return router
        return { history }
      },
    },
  }),
}))

beforeEach(() => {
  vi.mocked(useChatProject).mockReset()
  isLoggedIn.value = true
  drafts.value = createComposerDrafts().drafts
  viewPreference.value = createChatViewPreference()
  unread.value = new Set()
  rows.value = chats
  history.loadMore.mockClear()
  history.hasMore.value = true
  history.loading.value = false
  history.discovering.value = false
  sessions.reset()
  forPath.mockReset()
  originTabId.mockReset()
  navigate.mockReset().mockImplementation((_, options) => options?.onCommit?.())
  active.value = arrangement(home)
  tabs.value = []
})
afterEach(cleanup)

it('shows one indicator per chat and keeps quiet statuses accessible in both views', () => {
  const entries = ['question', 'error', 'complete', 'idle', 'unknown'].map(
    (status) => ({
      key: status,
      id: status,
      projectName: 'Gear',
      label: status,
      status,
      updatedAt: Date.now(),
    })
  )
  rows.value = entries
  unread.value = new Set(['question', 'error', 'complete'])
  render(<RecentChats />)
  for (const view of ['Recent', 'By project']) {
    fireEvent.click(screen.getByRole('button', { name: view }))
    expect(screen.getByRole('img', { name: 'Waiting for input' })).toHaveClass(
      'text-chat'
    )
    expect(screen.getByRole('img', { name: 'Error' })).toHaveClass(
      'text-destroy-80',
      'dark:text-destroy-40'
    )
    expect(screen.getAllByRole('img')).toHaveLength(3)
    const finished = screen.getByRole('button', {
      name: /complete Gear Finished Unread/,
    })
    expect(within(finished).getByRole('img', { name: 'Unread' })).toBeVisible()
    expect(within(finished).getByText('complete')).toHaveClass('font-bold')
    expect(within(finished).queryByRole('time') !== null).toBe(
      view === 'Recent'
    )
    expect(
      screen.getByRole('button', { name: /unknown Gear Status unavailable/ })
    ).toBeVisible()
  }
  act(() => {
    unread.value = new Set()
  })
  const read = screen.getByRole('button', { name: /complete Gear Finished/ })
  expect(within(read).queryByRole('img')).toBeNull()
  expect(within(read).getByRole('time')).toBeVisible()
  expect(within(read).getByText('complete')).toHaveClass('font-medium')
})

it('keeps the queue and unsent reply visible alongside working progress', () => {
  const row = {
    ...chats[0],
    id: 'saved',
    status: 'working',
    queuedPromptCount: 2,
    updatedAt: Date.now(),
  }
  rows.value = [row]
  render(<RecentChats />)
  const working = () => screen.getByRole('img', { name: 'Working' })
  expect(working()).toHaveClass('text-2')
  expect(working()).not.toHaveTextContent('2')
  expect(screen.getByText('2 queued')).toBeVisible()
  expect(screen.queryByRole('time')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'By project' }))
  expect(working()).toHaveTextContent('2')
  act(() => drafts.value.get(row.key).setText('One more change'))
  expect(screen.getByText('Draft')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Recent' }))
  expect(working()).toHaveTextContent('2')
  expect(screen.getByText('Draft')).toBeVisible()
  expect(
    screen.getByRole('button', {
      name: /Adjust teeth Gear Working 2 queued Draft/,
    })
  ).toBeVisible()
})

it('returns focus to the chat when Escape dismisses the project menu', async () => {
  const chat = {
    ...chats[0],
    id: 'teeth',
    project: { localProjectPath: '/Gear' },
  }
  rows.value = [chat]
  render(<RecentChats />)
  const row = screen.getByRole('button', { name: /Adjust teeth/ })
  fireEvent.contextMenu(screen.getByText('Adjust teeth'))
  const action = await screen.findByRole('button', {
    name: 'Open project in new design tab',
  })
  await waitFor(() => expect(action).toHaveFocus())
  fireEvent.keyDown(action, { key: 'Escape' })
  await waitFor(() => expect(row).toHaveFocus())
  expect(action).not.toBeInTheDocument()
  expect(navigate).not.toHaveBeenCalled()
})

it('opens a project from the Recent menu without selecting or reading the chat', async () => {
  const entries = [
    {
      ...chats[0],
      id: 'teeth',
      project: { localProjectPath: '/Gear' },
      status: 'complete',
    },
    {
      key: 'draft',
      label: 'New chat',
      projectName: 'New project',
      status: 'idle',
    },
  ]
  rows.value = entries
  unread.value = new Set(['a'])
  sessions.select({ kind: 'local', path: '/Other' }, 'other')
  const current = sessions.selection.peek()
  render(<RecentChats />)
  const action = { name: 'Open project in new design tab' }
  fireEvent.contextMenu(screen.getByText('New project'))
  expect(screen.queryByRole('button', action)).toBeNull()
  fireEvent.contextMenu(screen.getByText('Adjust teeth'))
  const open = await screen.findByRole('button', action)
  expect(navigate).not.toHaveBeenCalled()
  fireEvent.click(open)
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    '/local/%2FGear?workspace=modeling',
    expect.anything()
  )
  expect(sessions.selection.peek()).toBe(current)
  expect(screen.getByRole('img', { name: 'Unread' })).toBeVisible()
})

it('opens a Design tab from a collapsed project without expanding it', async () => {
  const entries = ['Adjust teeth', 'Check clearance'].map((label) => ({
    key: label,
    id: label,
    label,
    project: { remoteProjectId: 'gear-id' },
    projectName: 'Gear',
    status: 'working',
  }))
  rows.value = entries
  render(<RecentChats />)
  fireEvent.click(screen.getByRole('button', { name: 'By project' }))
  const group = screen.getByRole('button', { name: 'Gear 2 loaded' })
  fireEvent.click(group)
  fireEvent.contextMenu(group)
  const open = await screen.findByRole('button', {
    name: 'Open project in new design tab',
  })
  fireEvent.click(open)
  expect(group).toHaveAttribute('aria-expanded', 'false')
  expect(navigate).toHaveBeenCalledExactlyOnceWith(
    '/project/gear-id?workspace=modeling',
    expect.anything()
  )
  expect(sessions.selection.peek()).toBeUndefined()
})

it('keeps unread chats discoverable in collapsed projects and in search', () => {
  const project = { localProjectPath: '/Gear' }
  const entries = ['Adjust teeth', 'Check clearance'].map((label) => ({
    key: label,
    id: label,
    label,
    project,
    projectName: 'Gear',
    status: 'complete',
  }))
  rows.value = entries
  unread.value = new Set(['Check clearance'])
  render(<RecentChats />)
  fireEvent.click(screen.getByRole('button', { name: 'By project' }))
  const group = screen.getByRole('button', { name: 'Gear 2 loaded' })
  fireEvent.click(group)
  expect(group).toHaveAttribute('aria-expanded', 'false')
  expect(group).toHaveAccessibleName('Gear 2 loaded Unread')
  expect(screen.queryByText('Check clearance')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'clearance' },
  })
  expect(screen.getByRole('button', { name: 'Gear 1 match' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(
    screen.getByRole('button', { name: /Check clearance Gear .*Unread/ })
  ).toBeVisible()
  expect(screen.queryByText('Adjust teeth')).toBeNull()
  expect(navigate).not.toHaveBeenCalled()
})

it('reveals a requested draft in a folded group without losing the search', () => {
  const existing = { ...chats[0], id: 'existing', projectName: 'New project' }
  rows.value = [existing]
  render(<RecentChats />)
  fireEvent.click(screen.getByRole('button', { name: 'By project' }))
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'teeth' } })
  const group = screen.getByRole('button', { name: 'New project 1 match' })
  fireEvent.click(group)
  expect(group).toHaveAttribute('aria-expanded', 'false')
  act(() => {
    sessions.startDraft()
    const draft = {
      key: firstPromptKey(),
      status: 'idle',
      label: 'New chat',
      projectName: 'New project',
    }
    rows.value = [draft, existing]
  })
  expect(group).toHaveAttribute('aria-expanded', 'true')
  expect(search).toHaveValue('teeth')
  expect(screen.getByRole('button', { current: true })).toHaveAccessibleName(
    /New chat New project Draft/
  )
  expect(screen.getByRole('button', { current: true })).toHaveClass(
    'bg-chat/10'
  )
  fireEvent.change(search, { target: { value: 'adjust' } })
  expect(screen.queryByText('Draft')).toBeNull()
  expect(screen.getByText('Adjust teeth')).toBeVisible()
})

it('keeps the view and search local to each Chats Area', () => {
  render(
    <>
      <RecentChats />
      <RecentChats />
    </>
  )
  fireEvent.click(screen.getAllByRole('button', { name: 'By project' })[0])
  expect(
    screen.getAllByRole('button', { name: 'Recent', pressed: true })
  ).toHaveLength(1)
  fireEvent.change(screen.getAllByRole('searchbox')[0], {
    target: { value: 'missing' },
  })
  expect(screen.getByText('No matches in loaded chats')).toBeVisible()
  expect(screen.getByText('Adjust teeth')).toBeVisible()
  expect(
    screen.getAllByRole('button', { name: 'Load older chats' })
  ).toHaveLength(2)
})

it('loads older chats without discarding a search', () => {
  render(<RecentChats />)
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'bearing' } })
  expect(history.loadMore).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Load older chats' }))
  expect(history.loadMore).toHaveBeenCalledTimes(1)
  act(() => {
    rows.value = [
      ...chats,
      {
        key: 'b',
        projectName: 'Gear',
        label: 'Size the bearing',
        status: 'idle',
      },
    ]
    history.hasMore.value = false
  })
  expect(search).toHaveValue('bearing')
  expect(screen.getByText('Size the bearing')).toBeVisible()
  expect(screen.queryByText('Adjust teeth')).toBeNull()
  expect(screen.queryByText('Load older chats')).toBeNull()
  fireEvent.change(search, { target: { value: 'missing' } })
  expect(screen.getByText('No matching chats')).toBeVisible()
})

it('loads older chats only when requested', () => {
  render(<RecentChats />)
  const load = screen.getByRole('button', { name: 'Load older chats' })
  expect(history.loadMore).not.toHaveBeenCalled()
  fireEvent.click(load)
  expect(history.loadMore).toHaveBeenCalledOnce()
})

it('keeps older history accessible when there are no local chats', () => {
  rows.value = []
  render(<RecentChats />)
  expect(screen.getByText('Load older chats')).toBeVisible()
  expect(screen.getByRole('button', { name: 'New chat' })).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent('No chats loaded yet')
  expect(screen.queryByText('No recent chats')).toBeNull()
})

it('stops discovery when the retained Chats Area collapses and resumes on reveal', () => {
  const placement = createAreaPlacement()
  const stop = vi.fn()
  history.observeProjects.mockClear().mockReturnValueOnce(stop)
  const chats = (visible: boolean) => (
    <AreaPortal id="chats" placement={placement} visible={visible}>
      <RecentChats />
    </AreaPortal>
  )
  const view = render(chats(true))
  expect(history.observeProjects).toHaveBeenCalledOnce()
  view.rerender(chats(false))
  expect(stop).toHaveBeenCalledOnce()
  view.rerender(chats(true))
  expect(history.observeProjects).toHaveBeenCalledTimes(2)
})

it.each(['loading', 'discovering'] as const)(
  'waits for history while %s before showing an empty inbox',
  (phase) => {
    rows.value = []
    history.hasMore.value = false
    history[phase].value = true
    render(<RecentChats />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(screen.queryByText('No recent chats')).toBeNull()
  }
)

it('does not start a draft in the signed-out Home composer', () => {
  isLoggedIn.value = false
  render(<RecentChats />)
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect(sessions.draftRequest.value).toBeUndefined()
})

it.each(['visible', 'collapsed', 'missing'])(
  'focuses a %s workspace prompt in place with at most one layout edit',
  async (state) => {
    if (state === 'collapsed') {
      rows.value = []
      history.hasMore.value = false
    }
    const recent = area('recent', 'global', 'zookeeper.recent')
    const root: Layout =
      state === 'missing'
        ? recent
        : {
            kind: 'split',
            id: 'pair',
            direction: 'horizontal',
            sizes: [50, 50],
            children: [
              recent,
              area('chat', 'global', 'home.composer', state === 'collapsed'),
            ],
          }
    const tab = arrangement(root, 'design')
    active.value = tab
    const host = (
      <WorkspaceHost
        arrangement={tab}
        layout={tab.get()}
        update={tab.set}
        areas={[
          {
            scope: 'global',
            id: 'zookeeper.recent',
            label: 'Chats',
            icon: 'chat',
            Component: RecentChats,
          },
          {
            scope: 'global',
            id: 'home.composer',
            label: 'Zookeeper',
            icon: 'sparkles',
            Component: () => (
              <textarea
                data-zookeeper-composer=""
                aria-label="Ask Zookeeper"
                defaultValue="draft"
              />
            ),
          },
        ]}
        context={{ scope: 'global' }}
      />
    )
    function Host() {
      useSignals()
      return cloneElement(host, { layout: tab.get() })
    }
    render(<Host />)
    const button = screen.getByRole('button', { name: 'New chat' })
    fireEvent.click(button)
    const prompt = await screen.findByLabelText('Ask Zookeeper')
    await waitFor(() => expect(prompt).toHaveFocus())
    expect(sessions.draftRequest.value?.key).toBe(firstPromptKey())
    expect(prompt).toHaveValue('draft')
    button.focus()
    fireEvent.click(button)
    expect(prompt).toHaveFocus()
    expect(screen.getAllByLabelText('Ask Zookeeper')).toHaveLength(1)
    expect(navigate).not.toHaveBeenCalled()
    expect(
      leaves(tab.get()).filter(
        (item) => item.areaId === 'home.composer' && !item.collapsed
      )
    ).toHaveLength(1)
    expect(tab.canUndo()).toBe(state !== 'visible')
    if (state !== 'visible') {
      act(() => {
        tab.undo()
      })
      expect(tab.get()).toEqual(root)
      expect(tab.canUndo()).toBe(false)
    }
  }
)

it('resumes an attachment-only draft in an existing unbound Zookeeper Area', () => {
  const root = area('starter', 'project', 'ttc')
  active.value = arrangement(root)
  const draft = drafts.value.get(firstPromptKey())
  const file = new File(['bracket'], 'bracket.kcl')
  draft.setAttachments([{ file, isPastedText: false }])
  render(
    <div data-layout-surface="">
      <RecentChats />
      <section data-area-id="starter">
        <textarea data-zookeeper-composer="" aria-label="Ask Zookeeper" />
      </section>
    </div>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Resume draft' }))
  expect(screen.getByLabelText('Ask Zookeeper')).toHaveFocus()
  expect(draft.attachments()[0].file).toBe(file)
  expect(active.value.get()).toEqual(root)
  expect(active.value.canUndo()).toBe(false)
})

it.each(['trigger', 'search'])(
  'respects focus on the %s while Zookeeper loads',
  async (destination) => {
    active.value = arrangement(area('starter', 'global', 'home.composer'))
    const workspace = (ready: boolean) => (
      <div data-layout-surface="">
        <RecentChats />
        <section data-area-id="starter">
          {ready && (
            <textarea data-zookeeper-composer="" aria-label="Ask Zookeeper" />
          )}
        </section>
      </div>
    )
    const view = render(workspace(false))
    const button = screen.getByRole('button', { name: 'New chat' })
    fireEvent.click(button)
    const search = screen.getByRole('searchbox')
    button.focus()
    if (destination === 'search') search.focus()
    await act(async () => view.rerender(workspace(true)))
    expect(
      destination === 'search' ? search : screen.getByLabelText('Ask Zookeeper')
    ).toHaveFocus()
  }
)

function ProjectHeader() {
  const { newChat } = useRecentChatNavigation()
  return <NewChatButton onClick={newChat} />
}

function gearChat(
  cloud = false,
  readWriteAccess = true,
  awaitingHistorySelection = false
) {
  const path = '/Gear'
  const project = {
    metadata: { title: 'Gear', readWriteAccess },
    contents: { path },
    storage: cloud ? { projectId: 'gear-id' } : undefined,
  }
  const queue = signal([{ preparationFailed: true }])
  const hasPendingWork = signal(false)
  const chat = {
    project: signal(project),
    controller: signal(
      readWriteAccess
        ? {
            projectPath: path,
            queue,
            hasPendingWork,
            savingResults: signal(false),
            pendingConsent: signal(false),
            awaitingHistorySelection,
            isClearingChat: signal(false),
            currentConversationId: signal(
              awaitingHistorySelection ? undefined : 'previous'
            ),
          }
        : undefined
    ),
  }
  vi.mocked(useChatProject).mockReturnValue(chat)
  return { path, queue, hasPendingWork, controller: chat.controller }
}

it.each([true, false])(
  'explicitly selects New Chat when history has not chosen a conversation (Home preview: %s)',
  (preview) => {
    const { path, queue } = gearChat(false, true, true)
    queue.value = []
    sessions.setActiveKey(conversationKey(path))
    const { result } = renderHook(useRecentChatNavigation, {
      wrapper: ({ children }) => (
        <AreaPresentationContext.Provider
          value={{ config: preview ? { conversation: 'home' } : undefined }}
        >
          {children}
        </AreaPresentationContext.Provider>
      ),
    })
    expect(result.current.activeKey).toBe(conversationKey(path))
    act(() => result.current.newChat())
    expect(sessions.takeSelection(sessions.selection.peek())).toBeNull()
    expect(sessions.draftRequest.peek()?.projectPath).toBe(path)
  }
)

it('offers a saved new-project prompt from a view-only project without a controller', () => {
  gearChat(true, false)
  drafts.value.get(firstPromptKey()).setText('A separate Home idea')
  render(<RecentChats />)
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect(
    screen.getByRole('menuitem', { name: 'In Gear View-only project' })
  ).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(
    screen.getByRole('menuitem', {
      name: 'In a new project Resumes draft in Design',
    })
  )
  expect(navigate).toHaveBeenCalledWith(
    '/home?workspace=design',
    expect.anything()
  )
})

it('offers a separate Design draft and reuses its tab when one is open', async () => {
  const { path, queue } = gearChat()
  const draft = drafts.value.get(firstPromptKey(path))
  draft.setText('Keep the pitch')
  render(<RecentChats />)
  const button = screen.getByRole('button', { name: 'New chat' })
  fireEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(
    screen.getByRole('menuitem', {
      name: 'In a new project Opens a new Design tab',
    })
  ).toBeVisible()
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  await waitFor(() => expect(button).toHaveFocus())
  expect(navigate).not.toHaveBeenCalled()
  expect(sessions.draftRequest.peek()).toBeUndefined()

  const href = '/home?workspace=design'
  queue.value = []
  fireEvent.click(button)
  fireEvent.click(
    screen.getByRole('menuitem', {
      name: 'In a new project Opens a new Design tab',
    })
  )
  expect(navigate).toHaveBeenCalledWith(
    href,
    expect.objectContaining({
      state: expect.objectContaining({ designDraft: true }),
    })
  )
  act(() => {
    tabs.value = [
      {
        id: 'draft',
        scope: 'global',
        label: 'Design',
        href,
        query: signal(''),
        designDraft: true,
      },
    ]
  })
  fireEvent.click(button)
  fireEvent.click(
    screen.getByRole('menuitem', {
      name: 'In a new project Resumes draft in Design',
    })
  )
  expect(navigate).toHaveBeenCalledWith(
    href,
    expect.objectContaining({
      state: expect.objectContaining({
        workspaceTabId: 'draft',
        designDraft: true,
      }),
    })
  )
  expect(draft.text()).toBe('Keep the pitch')
})

it.each([
  { kind: 'local', preview: false, header: false },
  { kind: 'cloud', preview: false, header: false },
  { kind: 'local', preview: false, header: true },
  { kind: 'cloud', preview: true, header: true },
  { kind: 'cloud', preview: true, header: false },
])(
  'keeps the $kind project and focuses its first draft (Home preview $preview, header $header)',
  async ({ kind, preview, header }) => {
    if (kind === 'local') {
      rows.value = []
      history.hasMore.value = false
    }
    const { path, queue, hasPendingWork } = gearChat(kind === 'cloud')
    const root: Layout = {
      kind: 'split',
      id: 'project',
      direction: 'horizontal',
      sizes: [30, 70],
      children: [
        area('recent', 'global', 'zookeeper.recent'),
        area('chat', 'project', 'ttc'),
      ],
    }
    active.value = arrangement(root, preview ? 'home.preview' : 'modeling')
    sessions.setActiveKey(conversationKey(path, 'previous'))
    const draft = drafts.value.get(firstPromptKey(path))
    draft.setText('Keep the pitch')
    const workspace = (followUp: boolean) => (
      <AreaPresentationContext.Provider
        value={{ config: preview ? { conversation: 'home' } : undefined }}
      >
        <div data-layout-surface="">
          {!header && <RecentChats />}
          <section data-area-id="chat" data-area-type="ttc">
            {header && <ProjectHeader />}
            <textarea
              key={String(followUp)}
              data-zookeeper-composer=""
              data-follow-up={followUp || undefined}
              aria-label="Ask Zookeeper"
              defaultValue={followUp ? 'Unsent reply' : draft.text()}
            />
          </section>
        </div>
      </AreaPresentationContext.Provider>
    )
    const view = render(workspace(true))
    const button = screen.getByRole('button', { name: 'New chat' })
    const resumeDraft = () => {
      fireEvent.click(button)
      fireEvent.click(
        screen.getByRole('menuitem', {
          name: 'Resume draft in Gear Current project',
        })
      )
    }
    resumeDraft()
    expect(sessions.selection.peek()).toBeUndefined()
    hasPendingWork.value = true
    queue.value = []
    resumeDraft()
    expect(sessions.selection.peek()).toBeUndefined()
    hasPendingWork.value = false
    resumeDraft()
    const request = sessions.selection.peek()
    expect(request).toEqual({
      project: kind === 'cloud' ? { kind, id: 'gear-id' } : { kind, path },
      conversationId: null,
    })
    expect(screen.getByLabelText('Ask Zookeeper')).not.toHaveFocus()
    expect(screen.getByLabelText('Ask Zookeeper')).toHaveValue('Unsent reply')
    sessions.setActiveKey(conversationKey(path))
    view.rerender(workspace(false))
    const fresh = screen.getByLabelText('Ask Zookeeper')
    await waitFor(() => expect(fresh).toHaveFocus())
    expect(fresh).toHaveValue('Keep the pitch')
    resumeDraft()
    expect(sessions.selection.peek()).toBe(request)
    act(() => draft.setText(''))
    fireEvent.click(button)
    expect(
      screen.getByRole('menuitem', { name: 'In Gear Current project' })
    ).toBeVisible()
    expect(navigate).not.toHaveBeenCalled()
    expect(active.value.get()).toEqual(root)
  }
)

it('does not count a typed first prompt as a loaded conversation', () => {
  const project = { localProjectPath: '/Gear' }
  const row = { ...chats[0], project, id: 'saved' }
  const draft = {
    key: firstPromptKey('/Gear'),
    status: 'idle',
    projectName: 'Gear',
    project,
    label: 'Design a gear',
  }
  rows.value = [draft, row]
  render(<RecentChats />)
  fireEvent.click(screen.getByRole('button', { name: 'By project' }))
  expect(screen.getByRole('button', { name: 'Gear 1 loaded' })).toBeVisible()
  expect(screen.getByText(draft.label)).toBeVisible()
})

it.each([
  ['Home', 'result transfer'],
  ['Design', 'result transfer'],
  ['Home', 'cloud consent'],
  ['Design', 'cloud consent'],
])('keeps %s on the project during a pending %s', async (workspace, reason) => {
  const cloud = reason === 'cloud consent'
  const { controller, hasPendingWork, queue } = gearChat(cloud)
  queue.value = []
  hasPendingWork.value = true
  const current = controller.peek()!
  const blocked = cloud ? current.pendingConsent : current.savingResults
  blocked.value = true
  const { result } = renderHook(useRecentChatNavigation, {
    wrapper: ({ children }) => (
      <AreaPresentationContext.Provider
        value={{
          config: workspace === 'Home' ? { conversation: 'home' } : undefined,
        }}
      >
        {children}
      </AreaPresentationContext.Provider>
    ),
  })
  const project: HomeProjectEntry = {
    id: 'plate',
    name: 'Plate',
    source: 'local',
    status: 'local',
    localProjectPath: '/Plate',
    readWriteAccess: true,
  }
  expect(await result.current.openChat(project, 'holes')).toBe(false)
  expect(navigate).not.toHaveBeenCalled()
  blocked.value = false
  expect(await result.current.openChat(project, 'holes')).toBe(true)
})

it.each([
  ['Home', 'consent prompt'],
  ['Design', 'consent prompt'],
  ['Home', 'result transfer'],
  ['Design', 'result transfer'],
])(
  'reveals the current chat in %s without disconnecting a pending %s',
  async (workspace, reason) => {
    const { controller, path, queue, hasPendingWork } = gearChat()
    queue.value = []
    hasPendingWork.value = true
    const current = controller.peek()!
    const pending =
      reason === 'consent prompt'
        ? current.pendingConsent
        : current.savingResults
    pending.value = true
    const layout = arrangement(
      area('chat', 'project', 'ttc', true),
      workspace === 'Home' ? 'home.preview' : 'modeling'
    )
    active.value = layout
    const original = { kind: 'local' as const, path }
    sessions.select(original, 'previous')
    const selected = sessions.selection.peek()
    const { result } = renderHook(useRecentChatNavigation, {
      wrapper: ({ children }) => (
        <AreaPresentationContext.Provider
          value={{
            config: workspace === 'Home' ? { conversation: 'home' } : undefined,
          }}
        >
          {children}
        </AreaPresentationContext.Provider>
      ),
    })
    expect(
      await result.current.openChat(
        {
          id: 'gear',
          name: 'Gear',
          source: 'local',
          status: 'local',
          localProjectPath: path,
          readWriteAccess: true,
        },
        'previous'
      )
    ).toBe(true)
    expect(navigate).not.toHaveBeenCalled()
    expect(sessions.selection.peek()).toBe(selected)
    expect(controller.peek()).toBe(current)
    expect(pending.peek()).toBe(true)
    expect(
      leaves(layout.get()).find((leaf) => leaf.areaId === 'ttc')?.collapsed
    ).toBe(false)
  }
)

it('explains why a saved chat cannot open while New Chat is still saving', async () => {
  const { controller, queue, path } = gearChat()
  queue.value = []
  const current = controller.peek()!
  current.currentConversationId.value = undefined
  current.isClearingChat.value = true
  render(<Toaster />)
  const { result } = renderHook(useRecentChatNavigation)
  const project: HomeProjectEntry = {
    id: 'gear',
    name: 'Gear',
    source: 'local',
    status: 'local',
    localProjectPath: path,
    readWriteAccess: true,
  }
  expect(await result.current.openChat(project, 'older')).toBe(false)
  expect(
    await screen.findByText('The conversation is changing. Try again shortly.')
  ).toHaveAttribute('role', 'status')
  expect(navigate).not.toHaveBeenCalled()
  current.isClearingChat.value = false
  expect(await result.current.openChat(project, 'older')).toBe(true)
  expect(sessions.selection.peek()?.conversationId).toBe('older')
})

it.each(['draft', 'chat in the same project'])(
  'checks the current chat before opening another %s',
  async (destination) => {
    const { path, queue, hasPendingWork } = gearChat()
    const row =
      destination === 'draft'
        ? {
            key: firstPromptKey(),
            status: 'idle',
            projectName: 'New project',
            label: 'Start fresh',
          }
        : {
            key: 'other',
            status: 'unknown',
            projectName: 'Gear',
            label: 'Start fresh',
            id: 'other',
            project: { localProjectPath: path },
          }
    rows.value = [row]
    render(<RecentChats />)
    const select = () => fireEvent.click(screen.getByText('Start fresh'))
    select()
    expect(navigate).not.toHaveBeenCalled()
    queue.value = []
    hasPendingWork.value = true
    select()
    expect(navigate).not.toHaveBeenCalled()
    expect(sessions.selection.peek()).toBeUndefined()
    hasPendingWork.value = false
    select()
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce())
  }
)

it.each([
  {
    workspace: 'Home',
    project: { projectPath: '/Plate', remoteProjectId: 'plate-id' },
    href: '/project/plate-id?workspace=home.preview',
  },
  {
    workspace: 'Design',
    project: { localProjectPath: '/Plate' },
    href: '/local/%2FPlate?workspace=design',
  },
])(
  'opens a saved chat in another project while Zookeeper replies in $workspace',
  async ({ workspace, project, href }) => {
    const { queue, hasPendingWork } = gearChat()
    if (workspace === 'Home') store.visitHome('/home', 'home')
    hasPendingWork.value = true
    const row = {
      key: conversationKey('/Plate', 'holes'),
      status: 'idle',
      projectName: 'Plate',
      label: 'Check holes',
      id: 'holes',
      project,
    }
    rows.value = [row]
    render(
      <AreaPresentationContext.Provider
        value={{
          config: workspace === 'Home' ? { conversation: 'home' } : undefined,
        }}
      >
        <RecentChats />
      </AreaPresentationContext.Provider>
    )
    const select = () => fireEvent.click(screen.getByText(row.label))
    select()
    expect(navigate).not.toHaveBeenCalled()
    queue.value = []
    select()
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(href, expect.anything())
    )
    expect(sessions.selection.peek()?.conversationId).toBe('holes')
    if (workspace === 'Home') {
      expect(navigate.mock.lastCall?.[1]?.state?.workspaceTabId).toMatch(
        /^home:/
      )
      store.visitEmpty()
    }
    expect(hasPendingWork.peek()).toBe(true)
  }
)

it('opens the newer saved chat when a pending unassigned Home draft is superseded', async () => {
  active.value = arrangement(home, 'design')
  const homeLoad = Promise.withResolvers<undefined>()
  const chatLoad = Promise.withResolvers<undefined>()
  const visit = testNavigation(
    [
      { path: '/home', loader: () => homeLoad.promise },
      { path: '/local/*', loader: () => chatLoad.promise },
    ],
    { initialEntries: ['/design'] }
  )
  const disconnect = router.connect(
    visit.navigate,
    visit.navigation.cancelPending
  )
  try {
    const { result } = renderHook(useRecentChatNavigation)
    const draft = result.current.openChat()
    const saved = result.current.openChat(
      {
        id: 'plate',
        name: 'Plate',
        source: 'local',
        status: 'local',
        localProjectPath: '/Plate',
        readWriteAccess: true,
      },
      'holes'
    )
    homeLoad.resolve(undefined)
    const openedDraft = await draft
    chatLoad.resolve(undefined)
    expect(await saved).toBe(true)
    expect(openedDraft).toBe(false)
    expect(sessions.homeChat.peek().focus).toBe(false)
    expect(sessions.selection.peek()?.conversationId).toBe('holes')
  } finally {
    disconnect()
    visit.dispose()
    router.connect(navigate)
  }
})

it('ignores a delayed Home transition after a newer saved chat starts opening', async () => {
  const { queue } = gearChat()
  queue.value = []
  const delay = Promise.withResolvers<undefined>()
  const transition = vi
    .spyOn(homeTransition, 'returnToHomeChat')
    .mockImplementationOnce(async (_, open) => {
      await delay.promise
      await open()
    })
  const load = Promise.withResolvers<undefined>()
  navigate.mockImplementationOnce(async (_, options) => {
    await load.promise
    options?.onCommit?.()
  })
  try {
    const { result } = renderHook(
      () => ({
        header: useRecentChatNavigation(),
        list: useRecentChatNavigation(),
      }),
      {
        wrapper: ({ children }) => (
          <AreaPresentationContext.Provider
            value={{ config: { conversation: 'home' } }}
          >
            {children}
          </AreaPresentationContext.Provider>
        ),
      }
    )
    const draft = result.current.header.openChat()
    expect(transition).toHaveBeenCalledOnce()
    const saved = result.current.list.openChat(
      {
        id: 'plate',
        name: 'Plate',
        source: 'local',
        status: 'local',
        localProjectPath: '/Plate',
        readWriteAccess: true,
      },
      'holes'
    )
    delay.resolve(undefined)
    expect(await draft).toBe(false)
    expect(navigate).toHaveBeenCalledOnce()
    load.resolve(undefined)
    expect(await saved).toBe(true)
    expect(sessions.homeChat.peek().focus).toBe(false)
    expect(sessions.selection.peek()?.conversationId).toBe('holes')
  } finally {
    load.resolve(undefined)
    transition.mockRestore()
  }
})

it.each(['tab', 'new tab', 'Design draft'])(
  'keeps the saved chat reveal when an older %s transition runs late',
  async (earlier) => {
    const { queue } = gearChat()
    queue.value = []
    store.visitHome(
      '/home?workspace=design',
      'home:draft',
      'draft',
      'Design',
      true
    )
    store.visitHome('/home', 'home')
    const delay = Promise.withResolvers<undefined>()
    const transition = vi
      .spyOn(tabTransition, 'transitionTab')
      .mockImplementationOnce(async (_, __, open) => {
        await delay.promise
        await open()
      })
    const request = vi.spyOn(store, 'requestArea')
    const load = Promise.withResolvers<undefined>()
    navigate.mockImplementationOnce(async (_, options) => {
      await load.promise
      options?.onCommit?.()
    })
    try {
      const { result } = renderHook(useRecentChatNavigation)
      const previous =
        earlier === 'tab'
          ? actions.selectTab(tabs.peek()[0])
          : earlier === 'new tab'
            ? actions.newTab()
            : result.current.openChat()
      expect(transition).toHaveBeenCalledOnce()
      const saved = result.current.openChat(
        {
          id: 'plate',
          name: 'Plate',
          source: 'local',
          status: 'local',
          localProjectPath: '/Plate',
          readWriteAccess: true,
        },
        'holes'
      )
      delay.resolve(undefined)
      await previous
      expect(navigate).toHaveBeenCalledOnce()
      const reveal = navigate.mock.calls[0][1]?.state?.revealArea
      expect(reveal).toMatchObject({
        areaId: 'zookeeper.recent',
        alsoReveal: 'ttc',
      })
      expect(request.mock.results.at(-1)?.value).toBe(reveal)
      load.resolve(undefined)
      expect(await saved).toBe(true)
      expect(sessions.selection.peek()?.conversationId).toBe('holes')
    } finally {
      load.resolve(undefined)
      request.mockRestore()
      transition.mockRestore()
    }
  }
)

it('keeps an unassigned Home draft selected while a saved chat is loading', async () => {
  const pending = Promise.withResolvers<undefined>()
  const visit = testNavigation(
    [{ path: '/local/*', loader: () => pending.promise }],
    { initialEntries: ['/home'] }
  )
  const disconnect = router.connect(
    visit.navigate,
    visit.navigation.cancelPending
  )
  try {
    const { result } = renderHook(useRecentChatNavigation)
    const opening = result.current.openChat(
      {
        id: 'plate',
        name: 'Plate',
        source: 'local',
        status: 'local',
        localProjectPath: '/Plate',
        readWriteAccess: true,
      },
      'holes'
    )
    expect(await result.current.openChat()).toBe(true)
    pending.resolve(undefined)
    expect(await opening).toBe(false)
    expect(visit.entry.pathname).toBe('/home')
    expect(sessions.selection.peek()).toBeUndefined()
    expect(sessions.homeChat.peek().focus).toBe(true)
  } finally {
    disconnect()
    visit.dispose()
    router.connect(navigate)
  }
})

it.each(['tab selection', 'Back'])(
  'keeps New Chat in the visible project after a slow %s',
  async (change) => {
    const { path, queue } = gearChat()
    queue.value = []
    store.visitHome('/home', 'home:older')
    store.visitHome('/project/gear', 'home')
    const pending = Promise.withResolvers<undefined>()
    const load = vi.fn(() => pending.promise)
    const visit = testNavigation([{ path: '/home', loader: load }], {
      initialEntries: ['/home', '/project/gear'],
    })
    const disconnect = router.connect(
      visit.navigate,
      visit.navigation.cancelPending
    )
    try {
      const { result } = renderHook(useRecentChatNavigation)
      const opening =
        change === 'Back'
          ? visit.navigate(-1)
          : actions.selectTab(tabs.peek()[0])
      await waitFor(() => expect(load).toHaveBeenCalledOnce())
      act(() => result.current.newChat())
      expect(sessions.draftRequest.peek()?.projectPath).toBe(path)
      pending.resolve(undefined)
      await opening
      expect(visit.entry.pathname).toBe('/project/gear')
      if (change === 'Back') {
        await visit.navigate(-1)
        expect(visit.entry.pathname).toBe('/home')
      }
    } finally {
      pending.resolve(undefined)
      disconnect()
      visit.dispose()
      router.connect(navigate)
      store.visitEmpty()
    }
  }
)

it('leaves no conversation request for a later tab visit after reselecting the original tab', async () => {
  const { queue } = gearChat()
  queue.value = []
  store.visitHome('/home', 'home')
  const pending = Promise.withResolvers<undefined>()
  const visit = testNavigation(
    [{ path: '/local/*', loader: () => pending.promise }],
    {
      initialEntries: ['/home'],
    }
  )
  const disconnect = router.connect(
    visit.navigate,
    visit.navigation.cancelPending
  )
  try {
    const { result } = renderHook(useRecentChatNavigation)
    const opening = result.current.openChat(
      {
        id: 'plate',
        name: 'Plate',
        source: 'local',
        status: 'local',
        localProjectPath: '/Plate',
        readWriteAccess: true,
      },
      'older'
    )
    await actions.selectTab(tabs.peek()[0])
    pending.resolve(undefined)
    expect(await opening).toBe(false)
    expect(sessions.selection.peek()).toBeUndefined()
    await router.navigate('/local/%2FPlate')
    expect(sessions.takeSelection(sessions.selection.peek())).toBeUndefined()
  } finally {
    disconnect()
    visit.dispose()
    router.connect(navigate)
    store.visitEmpty()
  }
})

it.each([
  { workspace: 'Home', action: 'queued follow-up', destination: 'saved' },
  { workspace: 'Design', action: 'queued follow-up', destination: 'saved' },
  { workspace: 'Home', action: 'result transfer', destination: 'saved' },
  { workspace: 'Design', action: 'result transfer', destination: 'saved' },
  { workspace: 'Home', action: 'cloud consent', destination: 'saved' },
  { workspace: 'Design', action: 'cloud consent', destination: 'saved' },
  { workspace: 'Home', action: 'queued follow-up', destination: 'unassigned' },
  { workspace: 'Home', action: 'new draft', destination: 'unassigned' },
  { workspace: 'Home', action: 'resume', destination: 'unassigned' },
  {
    workspace: 'Design',
    action: 'queued follow-up',
    destination: 'unassigned',
  },
  { workspace: 'Design', action: 'new draft', destination: 'unassigned' },
  { workspace: 'Design', action: 'resume', destination: 'unassigned' },
  { workspace: 'Home', action: 'new draft', destination: 'saved' },
  { workspace: 'Design', action: 'new draft', destination: 'saved' },
  { workspace: 'Home', action: 'queued follow-up', destination: 'draft' },
  { workspace: 'Design', action: 'queued follow-up', destination: 'picker' },
  { workspace: 'Home', action: 'late connection', destination: 'saved' },
  { workspace: 'Design', action: 'replaced connection', destination: 'saved' },
  { workspace: 'Home', action: 'resume', destination: 'draft' },
  { workspace: 'Design', action: 'resume', destination: 'picker' },
])(
  'stays in $workspace after a $action while another chat loads ($destination)',
  async ({ workspace, action, destination }) => {
    const { path, queue, hasPendingWork, controller } = gearChat(
      action === 'cloud consent'
    )
    const initial = controller.peek()
    if (action === 'late connection') controller.value = undefined
    queue.value = []
    hasPendingWork.value = destination === 'saved'
    const pending = Promise.withResolvers<undefined>()
    const load = vi.fn(() => pending.promise)
    const visit = testNavigation(
      [
        {
          path: destination === 'unassigned' ? '/home' : '/local/*',
          loader: load,
        },
      ],
      {
        initialEntries: ['/project/gear'],
      }
    )
    const disconnect = router.connect(
      visit.navigate,
      visit.navigation.cancelPending
    )
    try {
      const { result } = renderHook(useRecentChatNavigation, {
        wrapper: ({ children }) => (
          <AreaPresentationContext.Provider
            value={{
              config:
                workspace === 'Home' ? { conversation: 'home' } : undefined,
            }}
          >
            {children}
          </AreaPresentationContext.Provider>
        ),
      })
      const plate: HomeProjectEntry = {
        id: 'plate',
        name: 'Plate',
        source: 'local',
        status: 'local',
        localProjectPath: '/Plate',
        readWriteAccess: true,
      }
      const opening =
        destination === 'unassigned'
          ? result.current.openChat()
          : destination === 'picker'
            ? result.current.open(plate)
            : result.current.openChat(
                plate,
                destination === 'draft' ? undefined : 'holes'
              )
      expect(load).toHaveBeenCalledOnce()
      if (action === 'new draft') {
        hasPendingWork.value = false
        act(() => result.current.newChat())
      } else if (action === 'result transfer') {
        controller.peek()!.savingResults.value = true
      } else if (action === 'cloud consent') {
        controller.peek()!.pendingConsent.value = true
      } else if (action === 'resume') {
        hasPendingWork.value = true
      } else if (initial && action.endsWith('connection')) {
        const nextQueue = signal<typeof queue.value>([])
        controller.value = { ...initial, queue: nextQueue }
        nextQueue.value = [{ preparationFailed: false }]
      } else queue.value = [{ preparationFailed: false }]
      pending.resolve(undefined)
      expect(await opening).toBe(false)
      expect(visit.entry.pathname).toBe('/project/gear')
      if (action === 'new draft') {
        expect(sessions.draftRequest.peek()?.projectPath).toBe(path)
        expect(sessions.selection.peek()?.conversationId).toBeNull()
      } else expect(sessions.selection.peek()).toBeUndefined()
    } finally {
      disconnect()
      visit.dispose()
      router.connect(navigate)
    }
  }
)

it.each(['queued', 'running', 'busy destination'])(
  'keeps the original route when a delayed chat switch becomes blocked (%s)',
  async (status) => {
    const { path, queue, hasPendingWork } = gearChat()
    queue.value = []
    const pending = Promise.withResolvers<undefined>()
    const visit = testNavigation(
      [{ path: '/local/*', loader: () => pending.promise }],
      { initialEntries: ['/home'] }
    )
    const disconnect = router.connect(
      visit.navigate,
      visit.navigation.cancelPending
    )
    try {
      const { result } = renderHook(useRecentChatNavigation)
      const opening = result.current.openChat(
        {
          id: 'gear',
          name: 'Gear',
          source: 'local',
          status: 'local',
          localProjectPath: status === 'busy destination' ? '/Plate' : path,
          readWriteAccess: true,
        },
        'older'
      )
      if (status === 'queued') queue.value = [{ preparationFailed: false }]
      else if (status === 'busy destination')
        forPath.mockReturnValue({
          projectPath: '/Plate',
          awaitingHistorySelection: false,
          isClearingChat: signal(false),
          currentConversationId: signal('other'),
          hasPendingWork: signal(true),
          queue: signal([]),
        })
      else hasPendingWork.value = true
      pending.resolve(undefined)
      expect(await opening).toBe(false)
      expect(sessions.selection.peek()).toBeUndefined()
      expect(visit.entry.pathname).toBe('/home')
    } finally {
      disconnect()
      visit.dispose()
      router.connect(navigate)
    }
  }
)

it.each(['running', 'completed', 'finished follow-up'])(
  'returns from Home to the Code tab that started the %s chat',
  async (status) => {
    const project = { localProjectPath: '/Plate' }
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    const opening = projects.openProject({
      contents: { path: '/Plate', name: 'Plate', children: [] },
      metadata: { title: 'Plate', readWriteAccess: true },
    })
    try {
      tabs.value = [
        {
          scope: 'project',
          id: 'tab:model',
          href: '/local/%2FPlate?file=main.kcl&workspace=modeling',
          opening,
          file: 'main.kcl',
        },
        {
          scope: 'project',
          id: 'independent-tab:part',
          href: '/local/%2FPlate?file=part.kcl&workspace=code',
          opening,
          file: 'part.kcl',
        },
      ]
      if (status === 'finished follow-up')
        originTabId.mockReturnValue('tab:model')
      if (status === 'completed')
        originTabId.mockReturnValue('independent-tab:part')
      else
        forPath.mockReturnValue({
          projectPath: project.localProjectPath,
          originTabId: 'independent-tab:part',
          awaitingHistorySelection: false,
          isClearingChat: signal(false),
          currentConversationId: signal('holes'),
          hasPendingWork: signal(status === 'running'),
          queue: signal([]),
        })
      const row = {
        key: 'holes',
        status: status === 'running' ? 'working' : 'complete',
        projectName: 'Plate',
        label: 'holes',
        id: 'holes',
        project,
      }
      rows.value = [row]
      render(<RecentChats />)
      fireEvent.click(screen.getByText('holes'))
      await waitFor(() =>
        expect(navigate).toHaveBeenCalledWith(
          '/local/%2FPlate?file=part.kcl&workspace=design',
          expect.objectContaining({
            state: expect.objectContaining({
              workspaceTabId: 'independent-tab:part',
            }),
          })
        )
      )
    } finally {
      projects.closeProject()
    }
  }
)

it('only opens the running chat when the destination project is busy', () => {
  const project = { localProjectPath: '/Plate' }
  forPath.mockReturnValue({
    projectPath: project.localProjectPath,
    awaitingHistorySelection: false,
    isClearingChat: signal(false),
    currentConversationId: signal('holes'),
    hasPendingWork: signal(true),
    queue: signal([]),
  })
  rows.value = ['holes', 'corners'].map((id) => ({
    key: conversationKey(project.localProjectPath, id),
    status: id === 'holes' ? 'working' : 'idle',
    projectName: 'Plate',
    label: id,
    id,
    project,
  }))
  render(<RecentChats />)
  fireEvent.click(screen.getByText('corners'))
  expect(sessions.selection.peek()).toBeUndefined()
  expect(navigate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('holes'))
  expect(sessions.selection.peek()?.conversationId).toBe('holes')
  expect(navigate).toHaveBeenCalledOnce()
})
