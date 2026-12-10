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
import { expect, it, vi } from 'vitest'

const registry = vi.hoisted(() => ({
  observe: vi.fn(),
  required: vi.fn(),
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry, fileOperations: { readFile: vi.fn() } }),
}))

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
    registry.observe.mockReturnValue(projects)
    const open = signal(false)
    const setPaneOpen = vi.fn((nextOpen: boolean) => {
      open.value = nextOpen
    })
    const selectConversation = vi.fn()
    const home: ZookeeperHomeService = {
      watchProject: vi.fn(),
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
      isPreviewLoading: () => false,
      cancelConversation: vi.fn(),
      runConversationAction: vi.fn(),
      selectConversation,
      setPaneOpen,
    }

    render(
      <ZookeeperProjectDrawer
        paneToggle={null}
        session={signal(undefined)}
        currentProject={signal(project)}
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
    expect(thumbnail).toHaveClass('bg-ml-green')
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
    expect(thumbnail).not.toHaveClass('bg-ml-green')
    expect(historyAction()).not.toBeInTheDocument()

    fireEvent.click(thumbnail)
    expect(open.value).toBe(false)
    await waitFor(() =>
      expect(thumbnail).toHaveAttribute('aria-pressed', 'false')
    )
    expect(thumbnail).toHaveClass('bg-ml-green')
    expect(selectConversation).not.toHaveBeenCalled()

    fireEvent.focus(screen.getByRole('button', { name: 'Open History' }))
    expect(historyAction()).toBeVisible()
  }
)
