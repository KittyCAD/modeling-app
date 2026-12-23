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
  default: () => <li />,
}))
vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry: { optional: () => undefined } }),
}))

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
        librariesSettingsHref="/library/local-library/settings?sort_by=name&tab=user#libraries"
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
  {
    selectLibrary,
    projectCount = 0,
    query = '',
  }: {
    selectLibrary?: (id?: string) => void
    projectCount?: number
    query?: string
  } = {}
) {
  render(
    <MemoryRouter>
      <ProjectLibraryPreviewRow
        selectLibrary={selectLibrary}
        library={library}
        projects={Array.from({ length: projectCount }, (_, index) => ({
          id: String(index),
          name: 'Project ' + index,
          source: 'remote',
          status: 'cloud-only',
          readWriteAccess: true,
        }))}
        query={query}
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

  it('links a directory library to its settings and back to all libraries', () => {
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
    ).toHaveAttribute(
      'href',
      '/library/local-library/settings?sort_by=name&tab=user#libraries'
    )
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
  it('links to the full library from the preview count and the footer', () => {
    const selectLibrary = vi.fn()
    renderProjectLibraryPreviewRow(cloudLibrary, {
      selectLibrary,
      projectCount: 19,
    })

    expect(screen.getAllByRole('listitem')).toHaveLength(6)
    const count = screen.getByRole('link', { name: 'Showing 6 of 19 projects' })
    expect(count).toHaveAttribute('href', '/library/' + cloudLibrary.id)
    fireEvent.click(count)
    expect(selectLibrary).toHaveBeenCalledWith(cloudLibrary.id)
    selectLibrary.mockClear()

    expect(screen.getByRole('region')).toHaveTextContent(
      'Showing 6 of 19 \u00b7 View all 19 projects'
    )
    const link = screen.getByRole('link', { name: 'View all 19 projects' })
    expect(link).toHaveAttribute('href', '/library/' + cloudLibrary.id)
    fireEvent.click(link)
    expect(selectLibrary).toHaveBeenCalledWith(cloudLibrary.id)
  })

  it.each([
    { projectCount: 0, query: '', label: '0 projects' },
    { projectCount: 1, query: '', label: '1 project' },
    { projectCount: 6, query: '', label: '6 projects' },
    { projectCount: 7, query: 'Project', label: '7 projects' },
  ])(
    'keeps the short count when all $projectCount projects are visible',
    ({ projectCount, query, label }) => {
      renderProjectLibraryPreviewRow(cloudLibrary, { projectCount, query })

      expect(screen.queryAllByRole('listitem')).toHaveLength(projectCount)
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument()
      expect(screen.queryByText(/Showing/)).toBeNull()
      expect(screen.queryByRole('link', { name: /View all/ })).toBeNull()
    }
  )

  it('selects a library inside the Area and preserves modified link clicks', () => {
    const selectLibrary = vi.fn()
    renderProjectLibraryPreviewRow(cloudLibrary, { selectLibrary })
    const link = screen.getByTestId('project-library-link')
    expect(link).toHaveAttribute('href', '/library/' + cloudLibrary.id)
    fireEvent.click(link, { ctrlKey: true })
    expect(selectLibrary).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(selectLibrary).toHaveBeenCalledWith(cloudLibrary.id)
  })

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
    expect(libraryLink).toHaveAttribute('href', '/library/cloud-personal')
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
