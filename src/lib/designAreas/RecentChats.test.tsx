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
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import {
  homeComposerPrompts,
  createComposerSessions,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/registry/contracts/router'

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
const chats = [{ key: 'a', projectName: 'Gear', label: 'Adjust teeth' }]
const rows = signal(chats)
const unread = signal(new Set<string>())
const viewPreference = signal(createChatViewPreference())
const history = {
  hasMore: signal(true),
  projectHistory: signal('complete'),
  loading: signal(false),
  failed: signal(false),
  loadMore: vi.fn(async (): Promise<void> => undefined),
}
const active = signal(arrangement(home))
const store = createWorkspaceTabs()
const tabs = store.items
const selection = computed(() => ({
  workspace: active.value.definition,
  arrangement: active.value,
}))
const navigate = vi.fn()
const router = createRouterRegistryService()
router.setNavigate(navigate)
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
            requestArea: vi.fn(),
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
  history.hasMore.value = true
  history.projectHistory.value = 'complete'
  history.loading.value = false
  history.failed.value = false
  history.loadMore.mockReset()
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
  expect(screen.getByText('No matching chats')).toBeVisible()
  expect(screen.getByText('Adjust teeth')).toBeVisible()
  expect(screen.getByText('Load older chats')).toBeVisible()
})

function savedChats(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    key: String(i),
    id: String(i),
    projectName: 'Gear',
    label: `Saved chat ${i + 1}`,
  }))
}

it('loads ten saved chats across sparse pages, then leaves older chats on demand', async () => {
  rows.value = []
  const saved = savedChats(11)
  const pages = [
    [],
    saved.slice(0, 1),
    saved.slice(1, 9),
    saved.slice(9, 10),
    saved.slice(10),
  ]
  history.projectHistory.value = 'pending'
  history.loadMore.mockImplementation(async () => {
    history.loading.value = true
    await Promise.resolve()
    const page = pages.shift()
    if (page) rows.value = [...rows.value, ...page]
    history.hasMore.value = pages.length > 0
    history.loading.value = false
  })
  const view = render(<RecentChats />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading')
  expect(screen.queryByText('Load older chats')).toBeNull()
  expect(history.loadMore).not.toHaveBeenCalled()
  act(() => {
    history.projectHistory.value = 'unloaded'
  })
  expect(await screen.findByText('Saved chat 10')).toBeVisible()
  expect(screen.queryByText('Saved chat 11')).toBeNull()
  expect(history.loadMore).toHaveBeenCalledTimes(4)
  view.unmount()
  render(<RecentChats />)
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'missing' },
  })
  expect(screen.getByText('No matching chats')).toBeVisible()
  expect(history.loadMore).toHaveBeenCalledTimes(4)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
  fireEvent.click(screen.getByText('Load older chats'))
  expect(await screen.findByText('Saved chat 11')).toBeVisible()
  expect(history.loadMore).toHaveBeenCalledTimes(5)
})

it('does not count a draft toward the ten saved chats', () => {
  rows.value = [...chats, ...savedChats(9)]
  history.projectHistory.value = 'unloaded'
  render(<RecentChats />)
  expect(history.loadMore).toHaveBeenCalledOnce()
})

it('stops short of ten when there are no more saved project chats', () => {
  rows.value = savedChats(3)
  history.projectHistory.value = 'complete'
  render(<RecentChats />)
  expect(screen.getByText('Saved chat 3')).toBeVisible()
  expect(history.loadMore).not.toHaveBeenCalled()
})

it('stops on a failed page and lets the user retry', () => {
  rows.value = []
  history.projectHistory.value = 'unloaded'
  history.loadMore.mockImplementationOnce(async () => {
    history.failed.value = true
  })
  render(<RecentChats />)
  expect(history.loadMore).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading chats' }))
  expect(history.loadMore).toHaveBeenCalledTimes(2)
})

it('keeps a draft visible while looking for saved chats and stops when closed', () => {
  history.projectHistory.value = 'unloaded'
  history.loading.value = true
  const view = render(<RecentChats />)
  expect(screen.getByText('Adjust teeth')).toBeVisible()
  expect(history.loadMore).not.toHaveBeenCalled()
  act(() => {
    history.loading.value = false
  })
  expect(history.loadMore).toHaveBeenCalledOnce()
  view.unmount()
  rows.value = []
  expect(history.loadMore).toHaveBeenCalledOnce()
})

it('keeps older history accessible when there are no local chats', () => {
  rows.value = []
  render(<RecentChats />)
  expect(screen.getByText('Load older chats')).toBeVisible()
  expect(screen.queryByText('No recent chats')).toBeNull()
})

it('waits for history before showing an empty inbox', () => {
  rows.value = []
  history.hasMore.value = false
  history.loading.value = true
  render(<RecentChats />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading')
  expect(screen.queryByText('No recent chats')).toBeNull()
})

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
            projectName: 'New project',
            label: 'Start fresh',
          }
        : {
            key: 'other',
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
