import {
  testNavigation,
  TestNavigation,
  TestView,
} from '@src/test-setup/navigation'
import { createTestWasmRegistryItem } from '@src/unitTestUtils'
import { App } from '@src/lib/app'
import { AppContext } from '@src/lib/boot'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { getActionButtonClasses } from '@src/components/actionButtonStyles'
import { withHomeProjectActionStatus } from '@src/lib/homeProjectActions'
import AppProjectCard from '@src/components/AppProjectCard/AppProjectCard'
import { PATHS } from '@src/lib/navigation/paths'
import type { ProjectStatus } from '@src/hooks/useProjectStatus'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import {
  ProjectCardList,
  ProjectLibraryPreviewRow,
} from '@src/routes/HomeProjectCards'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { lazy, Suspense, type ReactElement } from 'react'
import toast from 'react-hot-toast'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
  type Mock,
} from 'vitest'

const fileOperations = {
  stat: vi.fn().mockResolvedValue({}),
  readFile: vi.fn().mockResolvedValue(new Uint8Array()),
}

const NativeURL = URL
const now = Date.now()
let createObjectURLMock: Mock<typeof URL.createObjectURL>
let revokeObjectURLMock: Mock<typeof URL.revokeObjectURL>
const intersectionObservers = new Map<
  Element,
  {
    callback: IntersectionObserverCallback
    observer: IntersectionObserver
    disconnect: ReturnType<typeof vi.fn>
  }
>()

function setCardInView(card: Element, isIntersecting: boolean) {
  const observation = intersectionObservers.get(card)
  expect(observation).toBeDefined()
  if (!observation) {
    return
  }
  const rect = card.getBoundingClientRect()
  act(() => {
    observation.callback(
      [
        {
          target: card,
          isIntersecting,
          intersectionRatio: isIntersecting ? 1 : 0,
          boundingClientRect: rect,
          intersectionRect: rect,
          rootBounds: null,
          time: 0,
        },
      ],
      observation.observer
    )
  })
}

const cloudProject = {
  id: 'remote:project-123',
  name: 'old-cloud-title',
  title: 'Old cloud title',
  source: 'local',
  status: 'synced',
  remoteProjectId: 'project-123',
  localProjectPath: '/projects/old-cloud-title',
  localProjectName: 'old-cloud-title',
  readWriteAccess: true,
  modified: now,
  thumbnail: {
    type: 'local',
    path: '/projects/old-cloud-title/thumbnail.png',
  },
  kclFileCount: 1,
  directoryCount: 0,
  defaultFile: '/projects/old-cloud-title/main.kcl',
} satisfies HomeProjectEntry

function cardProject(kind: 'local' | 'cloud'): HomeProjectEntry {
  return kind === 'local'
    ? {
        ...cloudProject,
        id: 'local:/projects/old-cloud-title',
        status: 'local',
        remoteProjectId: undefined,
      }
    : {
        ...cloudProject,
        source: 'remote',
        status: 'cloud-only',
        localProjectPath: undefined,
        localProjectName: undefined,
        thumbnail: undefined,
      }
}

function createProjectActions({
  canOpen = vi.fn(() => true),
  rename = vi.fn().mockResolvedValue(undefined),
  delete: deleteProject = vi.fn().mockResolvedValue(undefined),
}: {
  canOpen?: HomeProjectActionsService['canOpen']
  rename?: HomeProjectActionsService['rename']
  delete?: HomeProjectActionsService['delete']
} = {}): HomeProjectActionsService {
  const actions = withHomeProjectActionStatus({
    watchRemoteThumbnail: vi.fn(() => vi.fn()),
    canDuplicate: () => true,
    canOpen,
    canRename: () => true,
    canDelete: () => true,
    canDuplicateToLibrary: () => true,
    canReviewDuplicateRealizations: (project) =>
      Boolean(project.duplicateRealizations?.length),
    canSeparateProjectCopies: (project) =>
      Boolean(
        project.localProjectPath && project.duplicateProjectIdPaths?.length
      ),
    open: vi.fn(async (entry: HomeProjectEntry) => ({
      address: entry.localProjectPath
        ? { type: 'local' as const, path: entry.localProjectPath }
        : { type: 'cloud' as const, projectId: 'project-123' },
      defaultFile: '/projects/old-cloud-title/main.kcl',
    })),
    duplicate: vi.fn().mockResolvedValue(undefined),
    rename,
    delete: deleteProject,
    getDuplicateToLibraryTargets: vi.fn(() => []),
    duplicateToLibrary: vi.fn().mockResolvedValue(undefined),
    deleteDuplicateRealizations: vi.fn().mockResolvedValue(undefined),
    separateProjectCopies: vi.fn().mockResolvedValue(undefined),
  })
  for (const method of [
    'open',
    'duplicate',
    'rename',
    'delete',
    'duplicateToLibrary',
    'deleteDuplicateRealizations',
    'separateProjectCopies',
  ] as const)
    vi.spyOn(actions, method)
  return actions
}

function renderProjectCard({
  density,
  project = cloudProject,
  projectActions = createProjectActions(),
  projectStatus,
}: {
  density?: 'default' | 'compact'
  project?: HomeProjectEntry
  projectActions?: HomeProjectActionsService
  projectStatus?: ProjectStatus
} = {}) {
  const router = testNavigation(
    [
      {
        path: '*',
        element: (
          <AppProjectCard
            density={density}
            project={project}
            projectActions={projectActions}
            fileOperations={fileOperations}
            projectStatus={projectStatus}
          />
        ),
      },
    ],
    { initialEntries: [PATHS.HOME] }
  )
  render(<TestView router={router} />)
  return { projectActions, router }
}

function clickRenameProject() {
  fireEvent.contextMenu(screen.getByTestId('project-link'))
  fireEvent.click(screen.getByTestId('project-card-context-rename'))
}

function submitRenameProject() {
  const renameForm = screen.getByTestId('project-rename-input').closest('form')
  expect(renameForm).not.toBeNull()
  if (!renameForm) {
    return
  }

  fireEvent.submit(renameForm)
}

describe('ProjectCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fileOperations.readFile.mockResolvedValue(new Uint8Array())
    createObjectURLMock = vi.fn(() => 'blob:thumbnail')
    revokeObjectURLMock = vi.fn()
    vi.stubGlobal(
      'URL',
      class extends NativeURL {
        static createObjectURL = createObjectURLMock
        static revokeObjectURL = revokeObjectURLMock
      }
    )
    intersectionObservers.clear()
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(function (callback: IntersectionObserverCallback) {
        const disconnect = vi.fn()
        const observer: IntersectionObserver = {
          root: null,
          rootMargin: '0px',
          scrollMargin: '0px',
          thresholds: [0],
          observe: vi.fn((target: Element) => {
            intersectionObservers.set(target, {
              callback,
              observer,
              disconnect,
            })
          }),
          unobserve: vi.fn(),
          disconnect,
          takeRecords: () => [],
        }
        return observer
      })
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  test.each(['local', 'cloud'] as const)(
    'keeps the %s card busy through project opening and navigation',
    async (kind) => {
      vi.useFakeTimers()
      const opening =
        Promise.withResolvers<
          Awaited<ReturnType<HomeProjectActionsService['open']>>
        >()
      const navigation = Promise.withResolvers<undefined>()
      const projectActions = createProjectActions()
      vi.mocked(projectActions.open).mockReturnValue(opening.promise)
      const project = cardProject(kind)
      const router = testNavigation(
        [
          {
            path: '/home',
            element: (
              <AppProjectCard
                project={project}
                projectActions={projectActions}
                fileOperations={fileOperations}
              />
            ),
          },
          {
            path: '*',
            loader: () => navigation.promise,
            element: <p>Editor ready</p>,
          },
        ],
        { initialEntries: ['/home'] }
      )
      render(<TestView router={router} />)
      try {
        const link = screen.getByTestId('project-link')
        const openingStatus = { name: 'Opening project Old cloud title' }
        fireEvent.click(link)
        expect(screen.getByRole('status', openingStatus)).toBeInTheDocument()
        expect(link.closest('li')).toHaveAttribute('aria-busy', 'true')
        fireEvent.click(link)
        expect(projectActions.open).toHaveBeenCalledOnce()
        await act(async () => {
          await vi.advanceTimersByTimeAsync(7_000)
        })
        expect(screen.getByRole('status', openingStatus)).toBeInTheDocument()
        await act(async () => {
          opening.resolve({
            address:
              kind === 'local'
                ? { type: 'local', path: '/project' }
                : { type: 'cloud', projectId: 'project-123' },
            defaultFile: '/project/main.kcl',
          })
          await opening.promise
        })
        expect(screen.getByRole('status', openingStatus)).toBeInTheDocument()
        await act(async () => {
          navigation.resolve(undefined)
          await navigation.promise
        })
        expect(screen.getByText('Editor ready')).toBeInTheDocument()
        expect(
          screen.queryByRole('status', openingStatus)
        ).not.toBeInTheDocument()
      } finally {
        opening.resolve(undefined)
        navigation.resolve(undefined)
        router.dispose()
        vi.useRealTimers()
      }
    }
  )

  test.each(['local', 'cloud'] as const)(
    'keeps the %s card busy until the next view commits',
    async (kind) => {
      vi.useFakeTimers()
      const nextView = Promise.withResolvers<{ default: () => ReactElement }>()
      const Editor = lazy(() => nextView.promise)
      const projectActions = createProjectActions()
      vi.mocked(projectActions.open).mockResolvedValue({
        address:
          kind === 'local'
            ? { type: 'local', path: '/project' }
            : { type: 'cloud', projectId: 'project-123' },
        defaultFile: '/project/main.kcl',
      })
      const project = cardProject(kind)
      const router = testNavigation(
        [
          {
            path: '/home',
            element: (
              <AppProjectCard
                project={project}
                projectActions={projectActions}
                fileOperations={fileOperations}
              />
            ),
          },
          { path: '*', element: <Editor /> },
        ],
        { initialEntries: ['/home'] }
      )
      const view = render(
        <Suspense fallback={<p>Loading view</p>}>
          <TestView router={router} />
        </Suspense>
      )
      try {
        const openingStatus = { name: 'Opening project Old cloud title' }
        await act(async () => {
          fireEvent.click(screen.getByTestId('project-link'))
          await vi.advanceTimersByTimeAsync(7_000)
        })
        expect(screen.getByRole('status', openingStatus)).toBeVisible()
        expect(screen.queryByText('Editor ready')).not.toBeInTheDocument()
        fireEvent.click(screen.getByTestId('project-link'))
        expect(projectActions.open).toHaveBeenCalledOnce()
        await act(async () => {
          nextView.resolve({ default: () => <p>Editor ready</p> })
          await nextView.promise
        })
        expect(screen.getByText('Editor ready')).toBeVisible()
        expect(
          screen.queryByRole('status', openingStatus)
        ).not.toBeInTheDocument()
      } finally {
        nextView.resolve({ default: () => <p>Editor ready</p> })
        view.unmount()
        vi.useRealTimers()
      }
    }
  )

  test.each(['empty', 'rejected'] as const)(
    'allows retry after an %s project open',
    async (outcome) => {
      const projectActions = createProjectActions()
      const opening =
        Promise.withResolvers<
          Awaited<ReturnType<HomeProjectActionsService['open']>>
        >()
      vi.mocked(projectActions.open)
        .mockReturnValueOnce(opening.promise)
        .mockResolvedValue(undefined)
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const openingStatus = { name: 'Opening project Old cloud title' }
        renderProjectCard({ projectActions })
        fireEvent.click(screen.getByTestId('project-link'))
        expect(screen.getByRole('status', openingStatus)).toBeInTheDocument()
        await act(async () => {
          if (outcome === 'rejected')
            opening.reject(new Error('Opening failed'))
          else opening.resolve(undefined)
          await opening.promise.catch(() => undefined)
        })
        expect(
          screen.queryByRole('status', openingStatus)
        ).not.toBeInTheDocument()
        fireEvent.click(screen.getByTestId('project-link'))
        expect(projectActions.open).toHaveBeenCalledTimes(2)
      } finally {
        log.mockRestore()
      }
    }
  )

  test.each(['grid', 'library preview'])(
    'only loads thumbnails for in-view cards in the %s',
    (view) => {
      const stopWatching = vi.fn()
      const projectActions = createProjectActions()
      vi.mocked(projectActions.watchRemoteThumbnail).mockReturnValue(
        stopWatching
      )
      const projects: HomeProjectEntry[] = ['first', 'second'].map((id) => ({
        ...cloudProject,
        id,
        remoteProjectId: id,
        source: 'remote',
        thumbnail: { type: 'remote', url: `https://example.test/${id}.png` },
      }))
      const props = {
        projects,
        projectActions,
        fileOperations,
        projectStatuses: new Map<string, ProjectStatus>(),
        onDuplicateToLibrary: vi.fn(),
      }
      const { unmount } = render(
        <TestNavigation>
          {view === 'grid' ? (
            <ProjectCardList {...props} />
          ) : (
            <ProjectLibraryPreviewRow
              {...props}
              query=""
              library={{
                id: 'cloud-personal',
                title: 'Cloud',
                type: 'cloud',
                path: '/cloud',
              }}
            />
          )}
        </TestNavigation>
      )
      const [firstCard, secondCard] = screen.getAllByRole('listitem')

      expect(projectActions.watchRemoteThumbnail).not.toHaveBeenCalled()
      expect(screen.queryAllByRole('presentation')).toHaveLength(0)
      setCardInView(firstCard, false)
      expect(projectActions.watchRemoteThumbnail).not.toHaveBeenCalled()

      setCardInView(firstCard, true)
      expect(
        projectActions.watchRemoteThumbnail
      ).toHaveBeenCalledExactlyOnceWith('first')
      expect(within(firstCard).getByRole('presentation')).toHaveAttribute(
        'src',
        'https://example.test/first.png'
      )
      expect(
        within(secondCard).queryByRole('presentation')
      ).not.toBeInTheDocument()

      setCardInView(firstCard, false)
      expect(stopWatching).toHaveBeenCalledTimes(1)
      expect(
        within(firstCard).queryByRole('presentation')
      ).not.toBeInTheDocument()
      setCardInView(secondCard, true)
      expect(projectActions.watchRemoteThumbnail).toHaveBeenLastCalledWith(
        'second'
      )
      expect(within(secondCard).getByRole('presentation')).toHaveAttribute(
        'src',
        'https://example.test/second.png'
      )

      unmount()
      expect(stopWatching).toHaveBeenCalledTimes(2)
      for (const { disconnect } of intersectionObservers.values()) {
        expect(disconnect).toHaveBeenCalledTimes(1)
      }
    }
  )

  test('loads local thumbnails without requesting their remote copy', async () => {
    fileOperations.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]))
    const { projectActions } = renderProjectCard()
    await waitFor(() =>
      expect(fileOperations.readFile).toHaveBeenCalledTimes(1)
    )

    const card = screen.getByRole('listitem')
    setCardInView(card, true)
    setCardInView(card, false)
    expect(projectActions.watchRemoteThumbnail).not.toHaveBeenCalled()
    expect(fileOperations.readFile).toHaveBeenCalledTimes(1)
    expect(createObjectURLMock).toHaveBeenCalledTimes(1)
  })

  test('requests a cold remote thumbnail and displays it when it arrives', () => {
    const projectActions = createProjectActions()
    const project = {
      ...cloudProject,
      source: 'remote',
      thumbnail: undefined,
    } satisfies HomeProjectEntry
    const renderCard = (project: HomeProjectEntry) => (
      <TestNavigation>
        <AppProjectCard
          project={project}
          projectActions={projectActions}
          fileOperations={fileOperations}
        />
      </TestNavigation>
    )
    const { rerender } = render(renderCard(project))
    const card = screen.getByRole('listitem')
    expect(projectActions.watchRemoteThumbnail).not.toHaveBeenCalled()
    setCardInView(card, true)
    expect(projectActions.watchRemoteThumbnail).toHaveBeenCalledExactlyOnceWith(
      'project-123'
    )
    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()

    rerender(
      renderCard({
        ...project,
        thumbnail: { type: 'remote', url: 'https://example.test/loaded.png' },
      })
    )
    expect(screen.getByRole('presentation')).toHaveAttribute(
      'src',
      'https://example.test/loaded.png'
    )
    expect(projectActions.watchRemoteThumbnail).toHaveBeenCalledTimes(1)

    setCardInView(card, false)
    rerender(
      renderCard({
        ...project,
        thumbnail: { type: 'remote', url: 'https://example.test/updated.png' },
      })
    )
    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
    setCardInView(card, true)
    expect(screen.getByRole('presentation')).toHaveAttribute(
      'src',
      'https://example.test/updated.png'
    )
  })

  test('pressing Enter without edits preserves a newer project title', async () => {
    const user = userEvent.setup()
    const projectActions = createProjectActions()
    const card = (title: string) => (
      <TestNavigation>
        <AppProjectCard
          project={{ ...cloudProject, title }}
          projectActions={projectActions}
          fileOperations={fileOperations}
        />
      </TestNavigation>
    )
    const { rerender } = render(card('Gear.kcl'))
    clickRenameProject()
    const input = screen.getByRole('textbox', { name: 'Project name' })
    await waitFor(() => expect(input).toHaveFocus())

    rerender(card('Flange 2'))
    expect(input).toHaveValue('Gear')
    await user.keyboard('{Enter}')

    expect(projectActions.rename).not.toHaveBeenCalled()
    expect(input).not.toBeInTheDocument()
    expect(screen.getByTestId('project-title')).toHaveTextContent('Flange 2')
  })

  test('eagerly shows cloud project renames while sync continues', async () => {
    const rename = vi.fn().mockResolvedValue(undefined)
    const { projectActions } = renderProjectCard({
      projectActions: createProjectActions({ rename }),
    })

    expect(screen.getByTestId('project-title')).toHaveTextContent(
      'Old cloud title'
    )

    clickRenameProject()
    fireEvent.change(screen.getByTestId('project-rename-input'), {
      target: { value: 'New cloud title' },
    })
    submitRenameProject()

    await waitFor(() => expect(projectActions.rename).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.getByTestId('project-title')).toHaveTextContent(
        'New cloud title'
      )
    )
  })

  test('eagerly shows local project title renames', async () => {
    const localProject = {
      ...cloudProject,
      id: 'local:/projects/local-folder',
      name: 'local-folder',
      title: 'Old local title',
      source: 'local',
      status: 'local',
      remoteProjectId: undefined,
      localProjectPath: '/projects/local-folder',
      localProjectName: 'local-folder',
      defaultFile: '/projects/local-folder/main.kcl',
    } satisfies HomeProjectEntry
    const rename = vi.fn().mockResolvedValue(undefined)
    const { projectActions } = renderProjectCard({
      project: localProject,
      projectActions: createProjectActions({ rename }),
    })

    expect(screen.getByTestId('project-title')).toHaveTextContent(
      'Old local title'
    )

    clickRenameProject()
    fireEvent.change(screen.getByTestId('project-rename-input'), {
      target: { value: '.New local title' },
    })
    submitRenameProject()

    await waitFor(() =>
      expect(projectActions.rename).toHaveBeenCalledWith(
        localProject,
        '.New local title'
      )
    )
    await waitFor(() =>
      expect(screen.getByTestId('project-title')).toHaveTextContent(
        '.New local title'
      )
    )
  })

  test.each([
    ['local', 'Wheel', 'Gear.kcl', 'Gear.kcl'],
    ['local', 'Wheel', ' Gear ', 'Gear'],
    ['cloud', 'Gear', 'Gear.kcl', 'Gear.kcl'],
  ] as const)(
    'shows a later external rename of a %s project after changing %s to "%s"',
    async (kind, initial, submitted, saved) => {
      const project = cardProject(kind)
      const projectActions = createProjectActions()
      const card = (title: string) => (
        <TestNavigation>
          <AppProjectCard
            project={{ ...project, title }}
            projectActions={projectActions}
            fileOperations={fileOperations}
          />
        </TestNavigation>
      )
      const { rerender } = render(card(initial))
      clickRenameProject()
      fireEvent.change(screen.getByTestId('project-rename-input'), {
        target: { value: submitted },
      })
      submitRenameProject()
      await waitFor(() =>
        expect(screen.queryByRole('status')).not.toBeInTheDocument()
      )
      expect(projectActions.rename).toHaveBeenCalledWith(
        { ...project, title: initial },
        submitted
      )

      rerender(card(saved))
      expect(screen.getByTestId('project-title')).toHaveTextContent('Gear')
      rerender(card('Flange 2'))
      expect(screen.getByTestId('project-title')).toHaveTextContent('Flange 2')
      clickRenameProject()
      expect(screen.getByTestId('project-rename-input')).toHaveValue('Flange 2')
    }
  )

  test.each(['local', 'cloud'] as const)(
    'returns a %s project to its original title before refreshed metadata arrives',
    async (kind) => {
      const project = {
        ...cardProject(kind),
        title: 'Original',
      } satisfies HomeProjectEntry
      const rename = vi.fn().mockResolvedValue(undefined)
      renderProjectCard({
        project,
        projectActions: createProjectActions({ rename }),
      })

      // Keep the original props while the library's metadata refresh is pending.
      for (const title of ['Renamed clone', 'Original']) {
        clickRenameProject()
        fireEvent.change(screen.getByTestId('project-rename-input'), {
          target: { value: title },
        })
        submitRenameProject()
        await waitFor(() =>
          expect(
            screen.queryByTestId('project-rename-input')
          ).not.toBeInTheDocument()
        )
        expect(screen.getByTestId('project-title')).toHaveTextContent(title)
      }
      expect(rename.mock.calls.map(([, title]) => title)).toEqual([
        'Renamed clone',
        'Original',
      ])
    }
  )

  test('shows duplicate copies badge and review action', async () => {
    const deleteDuplicateRealizations = vi.fn().mockResolvedValue(undefined)
    const projectActions = createProjectActions()
    projectActions.deleteDuplicateRealizations = deleteDuplicateRealizations
    renderProjectCard({
      projectActions,
      project: {
        ...cloudProject,
        duplicateRealizations: [
          {
            remoteProjectId: 'project-123',
            canonicalProjectPath: '/projects/old-cloud-title',
            localProjectPath: '/cloud/old-cloud-title-copy',
            localProjectName: 'old-cloud-title-copy',
            title: 'Old cloud title copy',
            libraryIds: ['cloud-personal'],
            libraryTitles: ['Personal Cloud'],
            duplicateRisk: 'exact',
            autoCleanupEligible: true,
          },
          {
            remoteProjectId: 'project-123',
            canonicalProjectPath: '/projects/old-cloud-title',
            localProjectPath: '/files/old-cloud-title-copy',
            localProjectName: 'old-cloud-title-copy',
            title: 'Old cloud title directory copy',
            libraryIds: ['directory-projects'],
            libraryTitles: ['Projects'],
            duplicateRisk: 'unknown',
            autoCleanupEligible: false,
          },
        ],
      },
    })

    expect(
      screen.getByTestId('project-duplicate-copies-badge')
    ).toHaveTextContent('Duplicate copies')

    fireEvent.contextMenu(screen.getByTestId('project-link'))
    expect(
      within(
        screen.getByTestId('project-card-context-review-duplicate-copies')
      ).getByLabelText('glasses')
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByTestId('project-card-context-review-duplicate-copies')
    )
    expect(screen.getByText('/cloud/old-cloud-title-copy')).toBeInTheDocument()
    expect(screen.getByText('/files/old-cloud-title-copy')).toBeInTheDocument()

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(2)
    fireEvent.click(checkboxes[0])

    fireEvent.click(screen.getByTestId('delete-confirmation'))

    await waitFor(() =>
      expect(deleteDuplicateRealizations).toHaveBeenCalledWith(
        expect.objectContaining({ id: cloudProject.id }),
        ['/files/old-cloud-title-copy']
      )
    )
  })

  test('offers to separate local project folders with the same project id', async () => {
    const projectActions = createProjectActions()
    renderProjectCard({
      projectActions,
      project: {
        ...cloudProject,
        status: 'local',
        remoteProjectId: undefined,
        duplicateProjectIdPaths: ['/projects/copied-project'],
      },
    })

    const badge = screen.getByTestId('project-duplicate-id-badge')
    const tooltip = screen.getByRole('tooltip', { hidden: true })
    expect(badge).toHaveTextContent('Shared history')
    expect(badge).toHaveClass('pointer-events-auto')
    expect(tooltip).toHaveTextContent('Project copies share Zookeeper history.')
    const showTooltip = vi.fn()
    Object.defineProperty(tooltip, 'showPopover', { value: showTooltip })
    fireEvent.mouseEnter(badge)
    expect(showTooltip).toHaveBeenCalledOnce()
    expect(screen.getByTestId('project-link')).toHaveAccessibleName(
      /Project copies share Zookeeper history/
    )
    expect(screen.queryByTestId('project-copy-warning')).not.toBeInTheDocument()

    fireEvent.contextMenu(screen.getByTestId('project-link'))
    fireEvent.click(
      screen.getByTestId('project-card-context-separate-project-copies')
    )
    expect(screen.getByText('Separate Project Copies')).toBeInTheDocument()
    expect(screen.getByLabelText('/projects/old-cloud-title')).toBeChecked()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass(
      getActionButtonClasses({ variant: 'secondary', size: 'md' })
    )
    const separateButton = screen.getByTestId(
      'separate-project-copies-confirmation'
    )
    expect(separateButton).toHaveClass(
      getActionButtonClasses({ variant: 'primary', size: 'md' })
    )
    expect(within(separateButton).getByLabelText('split')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('/projects/copied-project'))
    fireEvent.click(separateButton)

    await waitFor(() =>
      expect(projectActions.separateProjectCopies).toHaveBeenCalledWith(
        expect.objectContaining({
          localProjectPath: '/projects/old-cloud-title',
        }),
        '/projects/copied-project'
      )
    )
  })

  test.each([
    ['pending_review', 'Pending Review', 'pending-review-badge'],
    ['published', 'Published', 'published-badge'],
    ['changes_requested', 'Changes requested', 'changes-requested-badge'],
    ['rejected', 'Rejected', 'rejected-badge'],
  ] as const)(
    'shows the %s Aquarium publication status',
    (publicationStatus, label, testId) => {
      renderProjectCard({ projectStatus: { publicationStatus } })

      expect(screen.getByTestId(testId)).toHaveTextContent(label)
    }
  )

  test.each([
    ['private', 'Private'],
    ['draft', 'Draft'],
    ['deleted', 'Deleted'],
  ] as const)(
    'does not show the %s non-publication status',
    (publicationStatus, label) => {
      renderProjectCard({ projectStatus: { publicationStatus } })

      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
  )

  test('stacks Aquarium and conflict badges on a compact card', () => {
    renderProjectCard({
      density: 'compact',
      project: {
        ...cloudProject,
        status: 'conflicted',
        conflict: {
          conflictProjectPath: '/projects/old-cloud-title conflict',
          createdAt: new Date(now).toISOString(),
          remoteRevision: 'revision-123',
        },
      },
      projectStatus: { publicationStatus: 'pending_review' },
    })

    expect(screen.getByTestId('pending-review-badge')).toBeInTheDocument()
    expect(screen.getByTestId('cloud-conflict-badge')).toBeInTheDocument()
  })

  test('shows project actions in the card context menu', () => {
    renderProjectCard({ project: cardProject('local') })

    expect(screen.queryByText('Rename project')).not.toBeInTheDocument()
    expect(screen.queryByText('Delete project')).not.toBeInTheDocument()

    fireEvent.contextMenu(screen.getByTestId('project-link'))

    expect(screen.getByTestId('project-card-context-rename')).toHaveTextContent(
      'Rename project'
    )
    expect(screen.getByTestId('project-card-context-delete')).toHaveTextContent(
      'Delete project'
    )
    const moveProject = screen.getByRole('button', { name: /Move project/ })
    expect(moveProject).toBeDisabled()
    expect(
      screen.getByRole('group', { name: 'Move project' })
    ).toHaveAccessibleDescription('Only available for Cloud projects.')
    expect(
      screen.queryByTestId('project-card-context-review-duplicate-copies')
    ).not.toBeInTheDocument()
  })

  test('opens the destination pickers from Duplicate and Move', () => {
    const onDuplicateToLibrary = vi.fn()
    const projectActions = createProjectActions()
    const project = { ...cloudProject, changeLibrary: vi.fn() }
    render(
      <TestNavigation>
        <AppProjectCard
          project={project}
          projectActions={projectActions}
          fileOperations={fileOperations}
          onDuplicateToLibrary={onDuplicateToLibrary}
        />
      </TestNavigation>
    )

    fireEvent.contextMenu(screen.getByTestId('project-link'))
    expect(
      screen.getAllByRole('button', { name: /Duplicate project/ })
    ).toHaveLength(1)
    fireEvent.click(screen.getByTestId('project-card-context-duplicate'))

    expect(onDuplicateToLibrary).toHaveBeenCalledWith(project)
    expect(projectActions.duplicate).not.toHaveBeenCalled()

    fireEvent.contextMenu(screen.getByTestId('project-link'))
    fireEvent.click(screen.getByRole('button', { name: /Move project/ }))
    expect(project.changeLibrary).toHaveBeenCalledOnce()
  })

  test('clarifies that deleting a cloud-backed non-cloud library project keeps the cloud version', () => {
    renderProjectCard({
      project: {
        ...cloudProject,
        deleteRemoteOnDelete: false,
      },
    })

    fireEvent.contextMenu(screen.getByTestId('project-link'))
    fireEvent.click(screen.getByTestId('project-card-context-delete'))

    expect(
      screen.getByText(
        'This will delete the local copy of "Old cloud title". The cloud version will not be deleted.'
      )
    ).toBeInTheDocument()
  })

  test('does not dispatch duplicate deletes while confirmation is pending', async () => {
    let resolveDelete: () => void = () => undefined
    const pendingDelete = new Promise<void>((resolve) => {
      resolveDelete = resolve
    })
    const projectActions = createProjectActions({
      delete: vi.fn(() => pendingDelete),
    })
    renderProjectCard({ projectActions })

    fireEvent.contextMenu(screen.getByTestId('project-link'))
    fireEvent.click(screen.getByTestId('project-card-context-delete'))
    fireEvent.click(screen.getByTestId('delete-confirmation'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      screen.getByRole('status', { name: 'Deleting project Old cloud title' })
    ).toBeVisible()
    fireEvent.contextMenu(screen.getByTestId('project-link'))
    fireEvent.click(screen.getByTestId('project-card-context-delete'))

    expect(projectActions.delete).toHaveBeenCalledTimes(1)

    resolveDelete()
    await waitFor(() =>
      expect(screen.queryByText('Delete Project')).not.toBeInTheDocument()
    )
  })

  test.each(['local', 'cloud'] as const)(
    'closes rename immediately and keeps the %s card busy until failure permits retry',
    async (kind) => {
      vi.useFakeTimers()
      const gate = Promise.withResolvers<undefined>()
      const rename = vi.fn(() => gate.promise)
      const projectActions = createProjectActions({ rename })
      const project = cardProject(kind)
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
      const errorToast = vi.spyOn(toast, 'error').mockImplementation(() => '')
      renderProjectCard({ project, projectActions })
      try {
        const renameStatus = { name: 'Renaming project New title' }
        clickRenameProject()
        fireEvent.change(screen.getByTestId('project-rename-input'), {
          target: { value: 'New title' },
        })
        submitRenameProject()
        expect(
          screen.queryByTestId('project-rename-input')
        ).not.toBeInTheDocument()
        expect(screen.getByRole('status', renameStatus)).toBeVisible()
        expect(screen.getByTestId('project-link')).toHaveAttribute(
          'aria-disabled',
          'true'
        )
        fireEvent.click(screen.getByTestId('project-link'))
        expect(projectActions.open).not.toHaveBeenCalled()
        fireEvent.contextMenu(screen.getByTestId('project-link'))
        fireEvent.click(screen.getByTestId('project-card-context-rename'))
        expect(
          screen.queryByTestId('project-rename-input')
        ).not.toBeInTheDocument()
        fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(7_000)
        })
        expect(screen.getByRole('status', renameStatus)).toBeVisible()
        await act(async () => {
          gate.reject(new Error('Rename failed'))
          await gate.promise.catch(() => undefined)
        })
        expect(
          screen.queryByRole('status', renameStatus)
        ).not.toBeInTheDocument()
        expect(screen.getByTestId('project-link')).toHaveAttribute(
          'aria-disabled',
          'false'
        )
        expect(screen.getByTestId('project-title')).toHaveTextContent(
          'Old cloud title'
        )
        expect(errorToast).toHaveBeenCalledOnce()
        clickRenameProject()
        expect(screen.getByTestId('project-rename-input')).toBeVisible()
      } finally {
        gate.resolve(undefined)
        errorLog.mockRestore()
        errorToast.mockRestore()
        vi.useRealTimers()
      }
    }
  )

  test('shows duplication progress when the action starts outside the card', async () => {
    const gate = Promise.withResolvers<undefined>()
    const actions = createProjectActions()
    // Drive the same action service used by the command palette.
    const service = withHomeProjectActionStatus({
      ...actions,
      duplicateToLibrary: () => gate.promise,
    })
    renderProjectCard({ projectActions: service })
    let pending:
      | ReturnType<HomeProjectActionsService['duplicateToLibrary']>
      | undefined
    try {
      const duplicationStatus = { name: 'Duplicating project Old cloud title' }
      act(() => {
        pending = service.duplicateToLibrary(cloudProject, 'another-library')
      })
      expect(screen.getByRole('status', duplicationStatus)).toBeVisible()
      expect(screen.getByRole('listitem')).toHaveAttribute('aria-busy', 'true')
      await act(async () => {
        gate.resolve(undefined)
        await pending
      })
      expect(
        screen.queryByRole('status', duplicationStatus)
      ).not.toBeInTheDocument()
    } finally {
      gate.resolve(undefined)
      await pending
    }
  })

  test('selects the project title when opening rename from the context menu', async () => {
    renderProjectCard()

    clickRenameProject()

    const input = screen.getByTestId('project-rename-input')
    if (!(input instanceof HTMLInputElement)) {
      expect(input).toBeInstanceOf(HTMLInputElement)
      return
    }

    await waitFor(() => expect(input).toHaveFocus())

    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(input.value.length)
  })

  test('rejects a whitespace-only project name until it is corrected', async () => {
    const project = cardProject('local')
    const { projectActions } = renderProjectCard({ project })
    clickRenameProject()
    const input = screen.getByRole('textbox', { name: 'Project name' })
    const save = screen.getByRole('button', { name: 'Rename project' })

    fireEvent.input(input, { target: { value: '   ' } })
    fireEvent.click(save)
    expect(projectActions.rename).not.toHaveBeenCalled()
    expect(input).toBeInvalid()

    fireEvent.input(input, { target: { value: 'Pinion 2' } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(projectActions.rename).toHaveBeenCalledWith(project, 'Pinion 2')
    )
  })

  test('shows cloud sync blocked badge for upload permission failures', () => {
    renderProjectCard({
      project: {
        ...cloudProject,
        syncFailure: {
          kind: 'remote-upload-forbidden',
          message: 'Cloud sync cannot upload local changes.',
          at: new Date(now).toISOString(),
        },
      },
    })

    expect(screen.getByTestId('cloud-sync-blocked-badge')).toHaveTextContent(
      'Cloud sync blocked'
    )
  })

  test('keeps local thumbnail object URLs stable when the project object changes', async () => {
    fileOperations.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]))
    const projectActions = createProjectActions()
    const { rerender } = render(
      <TestNavigation>
        <AppProjectCard
          project={cloudProject}
          projectActions={projectActions}
          fileOperations={fileOperations}
        />
      </TestNavigation>
    )

    await waitFor(() =>
      expect(fileOperations.readFile).toHaveBeenCalledTimes(1)
    )
    expect(createObjectURLMock).toHaveBeenCalledTimes(1)

    rerender(
      <TestNavigation>
        <AppProjectCard
          project={{
            ...cloudProject,
            modified: now + 1,
            thumbnail: {
              type: 'local',
              path: '/projects/old-cloud-title/thumbnail.png',
            },
          }}
          projectActions={projectActions}
          fileOperations={fileOperations}
        />
      </TestNavigation>
    )

    expect(fileOperations.readFile).toHaveBeenCalledTimes(1)
    expect(createObjectURLMock).toHaveBeenCalledTimes(1)
    expect(revokeObjectURLMock).not.toHaveBeenCalled()
  })

  test('shows a permission hint instead of a file count for an unscanned local folder', () => {
    renderProjectCard({
      project: {
        ...cardProject('local'),
        readWriteAccess: false,
        defaultFile: '',
        kclFileCount: 0,
      },
      projectActions: createProjectActions({ canOpen: () => false }),
    })

    expect(screen.getByText('Check folder access')).toBeInTheDocument()
    expect(screen.queryByTestId('project-file-count')).not.toBeInTheDocument()
    expect(screen.getByTestId('project-edit-date')).toBeInTheDocument()
    expect(screen.getByTestId('project-link')).toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })

  test.each([
    ['scanned read-only folder', cardProject('local')],
    ['cloud-linked folder', { ...cloudProject, defaultFile: '' }],
    ['remote project', { ...cardProject('cloud'), defaultFile: '' }],
  ] as const)('keeps the zero file count for a %s', (_, project) => {
    renderProjectCard({
      project: { ...project, readWriteAccess: false, kclFileCount: 0 },
    })

    expect(screen.getByTestId('project-file-count')).toHaveTextContent('0')
    expect(screen.queryByText('Check folder access')).not.toBeInTheDocument()
  })

  test('eagerly shows cloud project rename modified time while sync continues', async () => {
    const project = {
      ...cloudProject,
      modified: 1,
    }
    const rename = vi.fn().mockResolvedValue(undefined)
    const { projectActions } = renderProjectCard({
      project,
      projectActions: createProjectActions({ rename }),
    })
    const previousEditedTime =
      screen.getByTestId('project-edit-date').textContent

    clickRenameProject()
    fireEvent.change(screen.getByTestId('project-rename-input'), {
      target: { value: 'New cloud title' },
    })
    submitRenameProject()

    await waitFor(() => expect(projectActions.rename).toHaveBeenCalled())
    await waitFor(() =>
      expect(screen.getByTestId('project-edit-date')).not.toHaveTextContent(
        previousEditedTime ?? ''
      )
    )
  })

  test.each([
    { local: true, shiftKey: false },
    { local: true, shiftKey: true },
    { local: false, shiftKey: false },
    { local: false, shiftKey: true },
    { local: true, shiftKey: false, ctrlKey: true },
  ])(
    'uses the library without Workspaces (local $local, Shift $shiftKey, Ctrl $ctrlKey)',
    async ({ local, shiftKey, ctrlKey = false }) => {
      const project = {
        ...cloudProject,
        source: local ? 'local' : 'remote',
        status: local ? 'synced' : 'cloud-only',
        localProjectPath: local ? '/projects/Bracket demo' : undefined,
        defaultFile: local ? cloudProject.defaultFile : undefined,
      } satisfies HomeProjectEntry
      const { projectActions, router } = renderProjectCard({ project })
      const link = screen.getByTestId('project-link')
      fireEvent.click(link, { shiftKey, ctrlKey })
      await waitFor(() =>
        expect(router.entry.pathname).toBe(
          local
            ? `${PATHS.LOCAL}/${encodeURIComponent('/projects/Bracket demo')}`
            : `${PATHS.PROJECT}/${encodeURIComponent(cloudProject.remoteProjectId)}`
        )
      )
      expect(projectActions.open).toHaveBeenCalledExactlyOnceWith(project)
    }
  )

  test.each([
    { kind: 'local', modifier: 'metaKey' },
    { kind: 'cloud', modifier: 'ctrlKey' },
  ] as const)(
    'requests a separate app tab for a $kind card clicked with $modifier',
    async ({ kind, modifier }) => {
      const app = App.fromProvided({
        registryOverrides: [createTestWasmRegistryItem()],
      })
      await app.registryReady
      app.registry.required(workspaceTabsService).visitHome('/home')
      vi.stubGlobal(
        'URL',
        class extends NativeURL {
          static createObjectURL = createObjectURLMock
          static revokeObjectURL = revokeObjectURLMock
        }
      )
      const router = testNavigation(
        [
          {
            path: '/home',
            element: (
              <AppContext.Provider value={app}>
                <AppProjectCard
                  project={{ ...cardProject(kind), defaultFile: undefined }}
                  projectActions={createProjectActions()}
                  fileOperations={fileOperations}
                />
              </AppContext.Provider>
            ),
          },
          { path: '*', element: <p>Project destination</p> },
        ],
        { initialEntries: ['/home'] }
      )
      render(<TestView router={router} />)
      try {
        fireEvent.click(screen.getByTestId('project-link'), {
          [modifier]: true,
        })
        await screen.findByText('Project destination')
        expect(router.entry.state).toMatchObject({
          newWorkspaceTab: true,
        })
        expect(router.entry.search).toBe('')
      } finally {
        router.dispose()
        await app.dispose()
      }
    }
  )

  test('distinguishes cloud copies even beyond the preview limit without renaming them', () => {
    const projects = ['a-11111111', 'b-22222222'].map((id) => ({
      ...cloudProject,
      id,
      remoteProjectId: id,
    }))
    const cards = (limit?: number) => (
      <TestNavigation>
        <ProjectCardList
          projects={projects}
          limit={limit}
          projectActions={createProjectActions()}
          fileOperations={fileOperations}
          projectStatuses={new Map()}
          onDuplicateToLibrary={vi.fn()}
        />
      </TestNavigation>
    )
    const { rerender } = render(cards())
    const [first, second] = screen.getAllByTestId('project-title')
    expect(first).toHaveTextContent('11111111 · Old cloud title')
    expect(second).toHaveTextContent('22222222 · Old cloud title')

    rerender(cards(1))
    expect(screen.getByTestId('project-title')).toHaveAttribute(
      'title',
      '11111111 · Old cloud title'
    )
    clickRenameProject()
    expect(screen.getByTestId('project-rename-input')).toHaveValue(
      'Old cloud title'
    )
  })

  test('focuses a requested library project by ID when it arrives without stealing focus on refresh', () => {
    const first = { ...cloudProject, id: 'first' }
    const second = { ...cloudProject, id: 'second' }
    const list = (projects: HomeProjectEntry[]) => (
      <TestNavigation>
        <ProjectCardList
          projects={projects}
          focusProjectId="second"
          projectActions={createProjectActions()}
          fileOperations={fileOperations}
          projectStatuses={new Map()}
          onDuplicateToLibrary={vi.fn()}
        />
      </TestNavigation>
    )
    const { rerender } = render(list([first]))
    rerender(list([first, second]))
    const [other, requested] = screen.getAllByTestId('project-link')
    expect(requested).toHaveFocus()
    other.focus()
    rerender(list([second, first]))
    expect(other).toHaveFocus()
  })

  test('an empty local project stays disabled without Workspace navigation', () => {
    const { projectActions } = renderProjectCard({
      project: { ...cardProject('local'), defaultFile: undefined },
    })
    const link = screen.getByTestId('project-link')
    expect(link).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(link, { ctrlKey: true })
    expect(projectActions.open).not.toHaveBeenCalled()
  })

  test('library rows keep project metadata, badges and inline rename', () => {
    render(
      <TestNavigation>
        <AppProjectCard
          list
          project={{
            ...cloudProject,
            modified: 0,
            directoryCount: 2,
            duplicateProjectIdPaths: ['/copy'],
          }}
          projectActions={createProjectActions()}
          fileOperations={fileOperations}
        />
      </TestNavigation>
    )
    const row = screen.getByTestId('project-link')
    expect(row).toHaveTextContent('Edited')
    expect(screen.getByTestId('project-edit-date')).toHaveAttribute(
      'title',
      new Date(0).toLocaleString()
    )
    expect(row).not.toHaveTextContent('Local')
    expect(row).not.toHaveTextContent('Synced')
    expect(screen.getByTestId('project-folder-count')).toHaveTextContent('2')
    expect(screen.getByTestId('project-duplicate-id-badge')).toBeVisible()
    clickRenameProject()
    expect(screen.getByTestId('project-rename-input')).toBeVisible()
  })

  test('opening a card from Libraries keeps the requested workspace', async () => {
    const router = testNavigation(
      [
        {
          path: '*',
          element: (
            <AppProjectCard
              projectWorkspace="manufacture"
              project={cardProject('cloud')}
              projectActions={createProjectActions()}
              fileOperations={fileOperations}
            />
          ),
        },
      ],
      { initialEntries: ['/home'] }
    )
    try {
      render(<TestView router={router} />)
      const link = screen.getByTestId('project-link')
      expect(link).toHaveAttribute('href', '/project/project-123')
      expect(link).not.toHaveAttribute('aria-current')
      fireEvent.click(link)
      await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'))
      expect(router.entry.search).toBe('?workspace=manufacture')
    } finally {
      router.dispose()
    }
  })

  test('the workspace shell preserves disabled project cards', () => {
    const projectActions = createProjectActions({ canOpen: () => false })
    const { router } = renderProjectCard({ projectActions })
    fireEvent.click(screen.getByTestId('project-link'), { shiftKey: true })
    expect(router.entry.pathname).toBe(PATHS.HOME)
    expect(projectActions.open).not.toHaveBeenCalled()
  })

  test('opens conflicted project cards without resolving cloud conflicts on Home', async () => {
    const project = {
      ...cloudProject,
      status: 'conflicted',
      conflict: {
        conflictProjectPath: '/projects/old-cloud-title conflict',
        createdAt: new Date(now).toISOString(),
        remoteRevision: 'revision-123',
      },
    } satisfies HomeProjectEntry
    const { projectActions } = renderProjectCard({
      project,
    })

    expect(screen.getByTestId('cloud-conflict-badge')).toHaveTextContent(
      'Cloud conflict'
    )

    fireEvent.click(screen.getByTestId('project-link'))

    await waitFor(() =>
      expect(projectActions.open).toHaveBeenCalledWith(project)
    )
    expect(
      screen.queryByTestId('cloud-conflict-dialog')
    ).not.toBeInTheDocument()
  })

  test('does not make conflict-only project cards openable from Home', () => {
    const projectActions = createProjectActions()
    vi.mocked(projectActions.canOpen).mockReturnValue(false)
    renderProjectCard({
      projectActions,
      project: {
        ...cloudProject,
        status: 'conflicted',
        defaultFile: undefined,
        conflict: {
          conflictProjectPath: '/projects/old-cloud-title conflict',
          createdAt: new Date(now).toISOString(),
          remoteRevision: 'revision-123',
        },
      },
    })

    expect(screen.getByTestId('cloud-conflict-badge')).toHaveTextContent(
      'Cloud conflict'
    )

    fireEvent.click(screen.getByTestId('project-link'))

    expect(projectActions.open).not.toHaveBeenCalled()
    expect(
      screen.queryByTestId('cloud-conflict-dialog')
    ).not.toBeInTheDocument()
  })
})
