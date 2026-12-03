import { signal } from '@preact/signals-core'
import { ZookeeperProjectDrawer } from '@src/lib/zookeeper/components/ZookeeperProjectDrawer'
import type { ZookeeperHomeService } from '@src/lib/zookeeper/registry/contract'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const projects = [
  {
    id: 'first',
    name: 'First project',
    source: 'local',
    status: 'local',
    localProjectPath: '/projects/first',
    readWriteAccess: true,
  },
  {
    id: 'second',
    name: 'Second project',
    source: 'local',
    status: 'local',
    localProjectPath: '/projects/second',
    readWriteAccess: true,
  },
] satisfies HomeProjectEntry[]

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    fileOperations: {},
    registry: {
      observe: () => ({ value: projects }),
      required: () => ({}),
    },
  }),
}))

it('lists only projects with conversations before the Zookeeper controller starts', () => {
  const setPaneOpen = vi.fn()
  const projectsWithConversations = signal(new Set(['first']))
  const home: ZookeeperHomeService = {
    watchProject: () => () => {},
    conversationsFor: (project) =>
      projectsWithConversations.value.has(project.id)
        ? [
            {
              id: `${project.id}-chat`,
              label: 'Saved chat',
              status: 'complete',
              preparing: false,
              queuedPromptCount: 0,
              updatedAt: 1,
            },
          ]
        : [],
    cancelConversation: vi.fn(),
    runConversationAction: vi.fn(),
    selectConversation: vi.fn(),
    setPaneOpen,
  }

  render(
    <ZookeeperProjectDrawer
      paneToggle={<button type="button">Zookeeper</button>}
      session={signal(undefined)}
      currentProject={signal({ path: '/projects/first' })}
      projectModificationTimes={signal(new Map())}
      home={home}
      open={signal(true)}
      selectedKey={signal(undefined)}
    />
  )

  const drawer = within(
    screen.getByRole('complementary', { name: 'Project drawer' })
  )
  const active = drawer.getByRole('button', { name: 'Open First project' })
  expect(active).toHaveAttribute('aria-current', 'true')
  expect(
    drawer.queryByRole('button', { name: 'Open Second project' })
  ).not.toBeInTheDocument()
  act(() => {
    projectsWithConversations.value = new Set(['first', 'second'])
  })
  expect(
    drawer.getByRole('button', { name: 'Open Second project' })
  ).toBeVisible()
  fireEvent.click(active)
  expect(setPaneOpen).toHaveBeenCalledWith(false)
})

it('reveals the remaining conversations in the same list', () => {
  const home: ZookeeperHomeService = {
    watchProject: () => () => {},
    conversationsFor: (project) =>
      project.id === 'first'
        ? Array.from({ length: 5 }, (_, index) => ({
            id: `chat-${index + 1}`,
            label: `Saved chat ${index + 1}`,
            status: 'complete',
            preparing: false,
            queuedPromptCount: 0,
            updatedAt: 5 - index,
          }))
        : [],
    cancelConversation: vi.fn(),
    runConversationAction: vi.fn(),
    selectConversation: vi.fn(),
    setPaneOpen: vi.fn(),
  }

  render(
    <ZookeeperProjectDrawer
      paneToggle={null}
      session={signal(undefined)}
      currentProject={signal({ path: '/projects/first' })}
      projectModificationTimes={signal(new Map())}
      home={home}
      open={signal(true)}
      selectedKey={signal(undefined)}
    />
  )

  const project = within(
    screen.getByRole('group', { name: 'First project conversations' })
  )
  fireEvent.mouseEnter(
    project.getByRole('button', { name: 'Open First project' })
  )
  const showMore = project.getByRole('button', {
    name: 'Show more conversations',
  })
  if (!showMore.parentElement) throw new Error('Missing conversation list')
  const list = within(showMore.parentElement)
  const conversationButtons = () =>
    list.getAllByRole('button', { name: /^First project: Saved chat/ })
  const listItems = () =>
    list.getAllByRole('button', {
      name: /^(First project: Saved chat|Show (more|fewer) conversations)/,
    })

  expect(listItems()).toEqual([...conversationButtons(), showMore])
  expect(conversationButtons()).toHaveLength(3)
  fireEvent.click(showMore)
  expect(conversationButtons()).toHaveLength(5)
  expect(listItems()).toEqual(conversationButtons())
  expect(conversationButtons()[3]).toHaveFocus()
})
