import {
  AreaPortal,
  createAreaPlacement,
} from '@src/lib/workspaces/AreaPlacement'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useChatProject } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { NewChatButton } from '@src/lib/zookeeper/components/NewChatButton'
import { useRecentChatNavigation } from '@src/lib/zookeeper/components/useRecentChatNavigation'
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
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createNavigationService } from '@src/lib/navigation/registry/service'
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
const navigate = vi.fn()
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
            requestArea: store.requestArea.bind(store),
            lastVisit: store.lastVisit,
          }
        if (service === projectConnectionsService)
          return { forPath: () => undefined }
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
  navigate.mockReset()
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

it('reports successful pages that add no chats until another chat appears', async () => {
  render(<RecentChats />)
  const load = screen.getByRole('button', { name: 'Load older chats' })
  fireEvent.click(load)
  expect(
    await screen.findByText('1 page loaded, no chats added')
  ).toHaveAttribute('aria-live', 'polite')
  fireEvent.click(load)
  expect(
    await screen.findByText('2 pages loaded, no chats added')
  ).toBeVisible()
  act(() => {
    rows.value = [...chats, { ...chats[0], key: 'b', label: 'Change pitch' }]
  })
  expect(screen.getByText('Change pitch')).toBeVisible()
  expect(screen.queryByText(/no chats added/)).toBeNull()
})

it('keeps Load older chats focused and ignores extra presses while loading', async () => {
  render(<RecentChats />)
  const load = screen.getByRole('button', { name: 'Load older chats' })
  load.focus()
  act(() => {
    history.loading.value = true
  })
  expect(load).toHaveFocus()
  expect(load).toHaveAttribute('aria-disabled', 'true')
  await act(async () => {
    fireEvent.click(load)
  })
  act(() => {
    history.loading.value = false
  })
  expect(load).toHaveFocus()
  expect(screen.queryByText(/no chats added/)).toBeNull()
  fireEvent.click(load)
  expect(await screen.findByText('1 page loaded, no chats added')).toBeVisible()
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

function gearChat(cloud = false, readWriteAccess = true) {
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
            currentConversationId: signal('previous'),
          }
        : undefined
    ),
  }
  vi.mocked(useChatProject).mockReturnValue(chat)
  return { path, queue, hasPendingWork }
}

it.each([undefined, 'code', 'modeling'])(
  'keeps Chats visible when returning to a Design text file with preference %s',
  async (preferred) => {
    const { queue } = gearChat()
    queue.value = []
    const projects = createProjectSessionService({
      readFile: vi.fn(),
      writeFile: vi.fn(),
    })
    function visit(name: string, file: string, workspace: string) {
      const path = '/' + name
      const opening = projects.openProject({
        contents: {
          path,
          name,
          children: [{ path: path + '/' + file, name: file, children: null }],
        },
        metadata: { title: name, readWriteAccess: true },
      })
      store.visitProject(
        { scope: 'project', project: { kind: 'local', path }, file },
        opening,
        projects.retain,
        workspace,
        'project-tab:' + name,
        undefined,
        preferred
      )
    }
    visit('Pin', 'notes.txt', 'code')
    visit('Gear', 'main.kcl', 'modeling')
    const row = {
      ...chats[0],
      id: 'saved',
      label: 'Adjust pin',
      projectName: 'Pin',
      project: { localProjectPath: '/Pin' },
    }
    rows.value = [row]
    try {
      render(<RecentChats />)
      fireEvent.click(screen.getByText('Adjust pin'))
      await waitFor(() => expect(navigate).toHaveBeenCalledOnce())
      expect(navigate.mock.calls[0]).toMatchObject([
        '/local/%2FPin?file=notes.txt&workspace=code',
        {
          state: {
            workspaceTabId: 'project-tab:Pin',
            revealArea: { areaId: 'zookeeper.recent', keepVisibleIn: 'code' },
          },
        },
      ])
      expect(sessions.selection.peek()).toEqual({
        project: { kind: 'local', path: '/Pin' },
        conversationId: 'saved',
      })
    } finally {
      store.dispose()
      projects.suspend()
    }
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

it.each(['draft', 'other project'])(
  'checks the current chat before following a %s row',
  async (destination) => {
    const { queue, hasPendingWork } = gearChat()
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
            projectName: 'Other',
            label: 'Start fresh',
            id: 'other',
            project: { localProjectPath: '/Other' },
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
