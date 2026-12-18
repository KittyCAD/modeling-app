import {
  LibraryListContext,
  LibraryNavigation,
} from '@src/lib/home/LibraryNavigation'
import { signal } from '@preact/signals-core'
import { apiProjectLibraries } from '@src/lib/cloudProjects/apiProjectLibraries'
import { describeCloudLibrary } from '@src/lib/cloudProjects/libraryPresentation'
import type { ProjectLibrary } from '@src/lib/projectLibraries'
import type { HomeProjectActionsService } from '@src/registry/contracts/homeProjects'
import { HomeHeader } from '@src/routes/HomeHeader'
import { ProjectLibraryPreviewRow } from '@src/routes/HomeProjectCards'
import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/components/AppProjectCard/AppProjectCard', () => ({
  default: () => null,
}))
vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))

const cloudLibrary = {
  id: 'cloud-personal',
  title: 'Personal Cloud',
  path: '/documents/Zoo Projects',
  type: 'cloud',
  presentation: describeCloudLibrary({}),
} satisfies ProjectLibrary

const libraryWithDescription = {
  ...cloudLibrary,
  presentation: describeCloudLibrary(
    {},
    '**Library notes**\n\n[Team handbook](https://zoo.dev)\n\n![Diagram <preview>](https://example.invalid/diagram.png)'
  ),
}

const projectActions = {
  pendingActions: signal(new Map()),
  watchRemoteThumbnail: vi.fn(() => vi.fn()),
  canOpen: vi.fn(() => false),
  canDuplicate: vi.fn(() => false),
  canRename: vi.fn(() => false),
  canDelete: vi.fn(() => false),
  canDuplicateToLibrary: vi.fn(() => false),
  canReviewDuplicateRealizations: vi.fn(() => false),
  canSeparateProjectCopies: vi.fn(() => false),
  open: vi.fn(async () => undefined),
  duplicate: vi.fn(async () => undefined),
  rename: vi.fn(async () => undefined),
  delete: vi.fn(async () => undefined),
  getDuplicateToLibraryTargets: vi.fn(() => []),
  duplicateToLibrary: vi.fn(async () => undefined),
  deleteDuplicateRealizations: vi.fn(async () => undefined),
  separateProjectCopies: vi.fn(async () => undefined),
} satisfies HomeProjectActionsService

function renderHomeHeader({
  library = cloudLibrary,
  libraryDetails,
  showLibraryBackLink = false,
  onRefresh,
  isRefreshing = false,
}: {
  library?: ProjectLibrary
  libraryDetails?: ReactNode
  showLibraryBackLink?: boolean
  onRefresh?: () => void
  isRefreshing?: boolean
} = {}) {
  render(
    <MemoryRouter>
      <HomeHeader
        title="Personal Cloud"
        onRefresh={onRefresh}
        isRefreshing={isRefreshing}
        library={library}
        setQuery={vi.fn()}
        sort="modified:desc"
        setSearchParams={vi.fn()}
        readWriteProjectDir={{ value: true, error: undefined }}
        libraryDetails={libraryDetails}
        showLibraryBackLink={showLibraryBackLink}
      />
    </MemoryRouter>
  )
}

function renderProjectLibraryPreviewRow(
  library: ProjectLibrary,
  legacyHomeSelected = false
) {
  render(
    <MemoryRouter>
      <ProjectLibraryPreviewRow
        legacyHomeSelected={legacyHomeSelected}
        library={library}
        projects={[]}
        query=""
        projectStatuses={new Map()}
        projectActions={projectActions}
        fileOperations={{
          stat: vi.fn(),
          readFile: vi.fn(),
        }}
        onDuplicateToLibrary={vi.fn()}
      />
    </MemoryRouter>
  )
}

describe('HomeHeader', () => {
  afterEach(() => vi.useRealTimers())

  it('allows another refresh after five seconds without showing it as busy during cooldown', async () => {
    vi.useFakeTimers()
    const onRefresh = vi.fn()
    renderHomeHeader({ onRefresh })
    const button = screen.getByRole('button', { name: 'Refresh projects' })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'false')
    await act(() => vi.advanceTimersByTime(4_999))
    fireEvent.click(button)
    expect(onRefresh).toHaveBeenCalledOnce()
    await act(() => vi.advanceTimersByTime(1))
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(onRefresh).toHaveBeenCalledTimes(2)
  })

  it('keeps refresh disabled after the cooldown while a request is still running', async () => {
    vi.useFakeTimers()
    renderHomeHeader({ onRefresh: vi.fn(), isRefreshing: true })
    await act(() => vi.advanceTimersByTime(5_000))
    expect(
      screen.getByRole('button', { name: 'Refresh projects' })
    ).toBeDisabled()
  })

  it.each([false, true])(
    'shows the refresh button with loading=%s',
    (isRefreshing) => {
      const onRefresh = vi.fn()
      renderHomeHeader({ onRefresh, isRefreshing })
      const button = screen.getByRole('button', { name: 'Refresh projects' })
      expect(button).toHaveAttribute('aria-busy', String(isRefreshing))
      if (isRefreshing) expect(button).toBeDisabled()
      else expect(button).toBeEnabled()
      fireEvent.click(button)
      expect(onRefresh).toHaveBeenCalledTimes(isRefreshing ? 0 : 1)
    }
  )
  it('renders contributed library details with the description', () => {
    renderHomeHeader({
      library: libraryWithDescription,
      libraryDetails: <span>Additional library details</span>,
    })

    const subtitle = screen.getByText(
      /Projects in this library are saved to your Zoo account/
    )
    expect(subtitle).toHaveTextContent('Additional library details')
    expect(subtitle.nextElementSibling).toContainElement(
      screen.getByRole('strong')
    )
    expect(screen.getByText('Diagram <preview>')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Diagram <preview>' })).toBeNull()
  })

  it('keeps non-directory locations out of the Settings link', () => {
    renderHomeHeader({ library: { ...cloudLibrary, type: 'external' } })

    expect(
      screen.getByText(/Projects in this library are saved to your Zoo account/)
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Storage type and model-training controls depend on your plan/
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId('project-directory-settings-link')
    ).not.toBeInTheDocument()
  })

  it('links a directory library to Local Libraries and back to Home', () => {
    renderHomeHeader({
      library: {
        id: 'local-library',
        title: 'Work',
        path: '/projects/work',
        type: 'directory',
      },
      showLibraryBackLink: true,
    })

    expect(
      screen.getByRole('link', { name: '/projects/work' })
    ).toHaveAttribute('href', '/home/settings?tab=user#libraries')
    const backLink = screen.getByRole('link', { name: 'All libraries' })
    expect(backLink).toHaveAttribute('href', '/home')
    expect(backLink.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')

    const detailsIcon = screen.getByTestId('project-library-details-icon')
    expect(detailsIcon.querySelector('svg')).toHaveAttribute(
      'aria-hidden',
      'true'
    )
  })
})

describe('ProjectLibraryPreviewRow', () => {
  it.each([true, false])(
    'keeps the Legacy Home selection on all three library links when selected=%s',
    (selected) => {
      renderProjectLibraryPreviewRow(cloudLibrary, selected)
      const links = screen.getAllByRole('link')
      expect(links).toHaveLength(3)
      for (const link of links)
        expect(link).toHaveAttribute(
          'href',
          selected
            ? '/library/cloud-personal?workspace=home'
            : '/library/cloud-personal'
        )
    }
  )
  it.each([
    { owner: 'organization', organizationId: 'org', icon: 'shared cloud' },
    { owner: 'personal', organizationId: undefined, icon: 'cloud' },
  ])('uses the $icon icon for a $owner library', ({ organizationId, icon }) => {
    const [library] = apiProjectLibraries([
      {
        id: 'designs',
        name: 'Designs',
        source: 'zds',
        org_id: organizationId,
      },
    ])
    renderProjectLibraryPreviewRow(library)

    expect(
      screen.getByTestId('project-library-link').querySelector('svg')
    ).toHaveAttribute('aria-label', icon)
  })

  it('keeps the cloud library subtitle and shows Markdown below it', () => {
    renderProjectLibraryPreviewRow(libraryWithDescription)

    const libraryLink = screen.getByTestId('project-library-link')
    const summaryDescription = screen.getByTestId(
      'project-library-summary-description'
    )
    expect(libraryLink).toHaveTextContent('Personal Cloud')
    expect(libraryLink.querySelector('svg')).toHaveAttribute(
      'aria-label',
      'cloud'
    )
    expect(summaryDescription.textContent).toBe(
      cloudLibrary.presentation.summaryDescription
    )
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe(
      cloudLibrary.presentation.detailsDescription
    )
    expect(screen.getByRole('strong')).toHaveTextContent('Library notes')
    const descriptionLink = screen.getByRole('link', { name: 'Team handbook' })
    expect(descriptionLink).toHaveAttribute('href', 'https://zoo.dev')
    expect(libraryLink).not.toContainElement(descriptionLink)
    expect(screen.getByText('Diagram <preview>')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Diagram <preview>' })).toBeNull()
  })
})

it('browses libraries and returns to the overview in place when docked', () => {
  const selectLibrary = vi.fn()
  render(
    <MemoryRouter initialEntries={['/project/test?file=main.kcl']}>
      <LibraryNavigation.Provider value={{ selectLibrary }}>
        <ProjectLibraryPreviewRow
          library={cloudLibrary}
          projects={[]}
          query=""
          projectStatuses={new Map()}
          projectActions={projectActions}
          fileOperations={{ stat: vi.fn(), readFile: vi.fn() }}
          onDuplicateToLibrary={vi.fn()}
        />
        <HomeHeader
          title={cloudLibrary.title}
          library={cloudLibrary}
          showLibraryBackLink
          setQuery={vi.fn()}
          sort="modified:desc"
          setSearchParams={vi.fn()}
          readWriteProjectDir={{ value: true, error: undefined }}
        />
      </LibraryNavigation.Provider>
    </MemoryRouter>
  )
  fireEvent.click(
    screen.getByRole('link', { name: 'Open Personal Cloud library' })
  )
  expect(selectLibrary).toHaveBeenLastCalledWith(cloudLibrary.id)
  fireEvent.click(screen.getByRole('link', { name: 'All libraries' }))
  expect(selectLibrary).toHaveBeenLastCalledWith(undefined)
})

it('keeps library sorting, search, refresh and creation on the compact toolbar', () => {
  const setSearchParams = vi.fn()
  const setQuery = vi.fn()
  const create = vi.fn()
  const refresh = vi.fn()
  render(
    <MemoryRouter>
      <LibraryListContext.Provider value={true}>
        <HomeHeader
          title="Libraries"
          isOverview
          query="gear"
          setQuery={setQuery}
          sort="name:desc"
          setSearchParams={setSearchParams}
          onCreateProject={create}
          onRefresh={refresh}
          readWriteProjectDir={{ value: true, error: undefined }}
        />
      </LibraryListContext.Provider>
    </MemoryRouter>
  )
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  expect(sort).toHaveValue('name')
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(setSearchParams).toHaveBeenLastCalledWith({ sort_by: 'name' })
  fireEvent.change(sort, { target: { value: 'recent' } })
  expect(setSearchParams).toHaveBeenLastCalledWith({ sort_by: 'modified:desc' })
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  expect(setQuery).toHaveBeenCalledWith('')
  fireEvent.click(screen.getByRole('button', { name: 'Refresh projects' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create project' }))
  expect(refresh).toHaveBeenCalledOnce()
  expect(create).toHaveBeenCalledOnce()
})
