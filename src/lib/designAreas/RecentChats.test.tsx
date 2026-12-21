import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ContextType } from 'react'
import { ProjectZookeeperContext } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import { conversationKey } from '@src/lib/zookeeper/registry/contract'
import { RecentChats } from '@src/lib/designAreas/RecentChats'
import { createChatViewPreference } from '@src/lib/zookeeper/recentChats'
import { computed, signal } from '@preact/signals-core'
import { area, home, homeTools } from '@src/lib/workspaces/presets'
import {
  createArrangement,
  leaves,
  type Layout,
} from '@src/lib/workspaces/layout'
import { WorkspaceHost } from '@src/lib/workspaces/WorkspaceHost'
import { useSignals } from '@preact/signals-react/runtime'
import { cloneElement } from 'react'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import {
  homeComposerPrompts,
  createComposerSessions,
} from '@src/lib/zookeeper/registry/composer'
import { routerService } from '@src/registry/contracts/router'

const sessions = createComposerSessions()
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
const history = { hasMore: signal(true), loading: signal(false) }
const active = signal(arrangement(home))
const selection = computed(() => ({
  workspace: active.value.definition,
  arrangement: active.value,
}))
const navigate = vi.fn()

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry: {
      required: () => ({
        rows,
        unread,
        viewPreference,
      }),
      optional: (service: unknown) => {
        if (service === workspaceTabsService)
          return {
            selection,
            items: signal([]),
            activeId: signal(undefined),
          }
        if (service === homeComposerPrompts) return sessions
        if (service === routerService) return { navigate }
        return { history }
      },
    },
  }),
}))

vi.mock('@src/lib/zookeeper/components/composerDraft', () => ({
  useComposerDraft: () => ({ text: '', attachments: [] }),
}))

beforeEach(() => {
  viewPreference.value = createChatViewPreference()
  unread.value = new Set()
  rows.value = chats
  history.hasMore.value = true
  history.loading.value = false
  sessions.clearHomeFocus()
  sessions.setActiveKey(undefined)
  sessions.selection.value = undefined
  navigate.mockReset()
  active.value = arrangement(home)
})
afterEach(cleanup)

it('keeps questions accented and tones down finished chats once read', () => {
  const entries = ['working', 'question', 'complete'].map((status) => ({
    key: status,
    id: status,
    projectName: 'Gear',
    label: status,
    status,
    queuedPromptCount: status === 'working' ? 2 : 0,
  }))
  rows.value = entries
  unread.value = new Set(['question', 'complete'])
  render(<RecentChats />)
  const working = screen.getByRole('img', { name: 'Working' })
  expect(working).toHaveClass('text-2')
  expect(working).toHaveAttribute('title', 'Working')
  expect(working).toHaveTextContent('2')
  const finished = screen.getByRole('img', { name: 'Finished' })
  expect(finished).toHaveClass('text-chat')
  act(() => {
    unread.value = new Set()
  })
  expect(finished).toHaveClass('text-2')
  expect(screen.getByRole('img', { name: 'Waiting for input' })).toHaveClass(
    'text-chat'
  )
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

it('previews an empty inbox in just one Area and restores its chats', () => {
  render(
    <>
      <RecentChats />
      <RecentChats />
    </>
  )
  fireEvent.change(screen.getAllByRole('searchbox')[0], {
    target: { value: 'missing' },
  })
  expect(screen.getByText('No matching chats')).toBeVisible()
  fireEvent.click(screen.getAllByText('Show empty state')[0])
  expect(screen.getByText('No recent chats')).toBeVisible()
  expect(screen.getAllByRole('searchbox')).toHaveLength(1)
  expect(screen.getByText('Gear')).toBeVisible()
  expect(screen.getByText('Load older chats')).toBeVisible()
  fireEvent.click(screen.getByText('Show chats'))
  expect(screen.getAllByText('Gear')).toHaveLength(2)
  expect(screen.getAllByText('Load older chats')).toHaveLength(2)
})

it.each(['visible', 'collapsed', 'removed'])(
  'opens and requests focus for a %s Zookeeper Area',
  async (state) => {
    rows.value = []
    history.hasMore.value = false
    let layout: Layout = area('recent', 'global', 'zookeeper.recent')
    if (state !== 'removed') {
      layout = {
        kind: 'split',
        id: 'home',
        direction: 'horizontal',
        sizes: [1, 2],
        children: [
          layout,
          area('composer', 'global', 'home.composer', state === 'collapsed'),
        ],
      }
    }
    active.value = arrangement(layout)
    render(<RecentChats />)
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(
      screen.getByRole('heading', { name: 'No recent chats' })
    ).toBeVisible()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'New Chat' }))
    })
    expect(
      leaves(active.value.get()).map((item) => [item.areaId, item.collapsed])
    ).toEqual([
      ['zookeeper.recent', false],
      ['home.composer', false],
    ])
    expect(sessions.homeChat.value.focus).toBe(true)
  }
)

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

it('returns to Home and temporarily folds its tools for an empty inbox', async () => {
  const dashboard = active.value
  active.value = arrangement(area('other', 'global', 'cad'), 'design')
  navigate.mockImplementationOnce(() => {
    active.value = dashboard
  })
  rows.value = []
  history.hasMore.value = false
  render(<RecentChats />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'New Chat' }))
  })
  expect(navigate).toHaveBeenCalledWith('/home', expect.anything())
  expect(homeTools(dashboard.get()).map((item) => item.collapsed)).toEqual([
    true,
    true,
    true,
  ])
  expect(dashboard.savedLayout()).toEqual(home)
  expect(sessions.homeChat.value.focus).toBe(true)
})

it.each(['visible', 'collapsed', 'missing'])(
  'focuses a %s workspace prompt in place with at most one layout edit',
  async (state) => {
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
    const button = screen.getByRole('button', {
      name: 'New chat in this workspace',
    })
    fireEvent.click(button)
    const prompt = await screen.findByLabelText('Ask Zookeeper')
    await waitFor(() => expect(prompt).toHaveFocus())
    expect(prompt).toHaveValue('draft')
    button.focus()
    fireEvent.click(button)
    expect(prompt).toHaveFocus()
    expect(screen.getAllByLabelText('Ask Zookeeper')).toHaveLength(1)
    expect(navigate).not.toHaveBeenCalled()
    expect(
      leaves(tab.savedLayout()).filter(
        (item) => item.areaId === 'home.composer' && !item.collapsed
      )
    ).toHaveLength(1)
    expect(tab.canUndo()).toBe(state !== 'visible')
    if (state !== 'visible') {
      act(() => {
        tab.undo()
      })
      expect(tab.savedLayout()).toEqual(root)
      expect(tab.canUndo()).toBe(false)
    }
  }
)

it.each(['local', 'cloud'])(
  'starts a fresh %s project chat and focuses the replacement prompt',
  async (kind) => {
    const path = '/Gear'
    const project = {
      contents: { path },
      storage: kind === 'cloud' ? { projectId: 'gear-id' } : undefined,
    }
    const chat = {
      opening: { project: signal(project) },
    } as unknown as ContextType<typeof ProjectZookeeperContext>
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
    active.value = arrangement(root, 'modeling')
    sessions.setActiveKey(conversationKey(path, 'previous'))
    const workspace = (followUp: boolean) => (
      <ProjectZookeeperContext.Provider value={chat}>
        <div data-layout-surface="">
          <RecentChats />
          <section data-area-id="chat">
            <textarea
              key={String(followUp)}
              data-zookeeper-composer=""
              data-follow-up={followUp || undefined}
              aria-label="Ask Zookeeper"
              defaultValue={followUp ? 'Unsent reply' : ''}
            />
          </section>
        </div>
      </ProjectZookeeperContext.Provider>
    )
    const view = render(workspace(true))
    const button = screen.getByRole('button', {
      name: 'New chat in this workspace',
    })
    fireEvent.click(button)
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
    expect(fresh).toHaveValue('')
    fireEvent.click(button)
    expect(sessions.selection.peek()).toBe(request)
    expect(navigate).not.toHaveBeenCalled()
    expect(active.value.savedLayout()).toEqual(root)
  }
)
