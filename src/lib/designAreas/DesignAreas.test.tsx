import {
  factoryJobsFacet,
  libraryProjectWorkspaceFacet,
  factoryJobsNoticeFacet,
  type FactoryJob,
} from '@src/lib/home/registry/contract'
import {
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import Design from '@src/lib/designAreas/Design'
import { Manufacturing, Interface } from '@src/lib/designAreas/DesignAreas'
import {
  type HomeProjectEntry,
  homeProjectEntriesFacet,
  homeProjectSettledLibraryIdsFacet,
  homeProjectActionsService,
} from '@src/registry/contracts/homeProjects'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'
import {
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
} from '@src/registry/contracts/projectLibraries'
import { routerService } from '@src/registry/contracts/router'
import { settingsService } from '@src/registry/contracts/settings'
import { projectSearchFocusRequest } from '@src/lib/searchFocusRequests'
import { factoryService } from '@src/lib/manufacturing/registry/contract'
import { signal } from '@preact/signals-core'
import { ProjectSearchBar } from '@src/components/ProjectSearchBar'
import { LibraryLinks } from '@src/lib/home/GlobalContent'

const tabStore = {
  selection: signal(undefined),
  items: signal([]),
  requestArea: (href: string, areaId: string) => ({
    href,
    areaId,
    requestId: 'request',
  }),
}
const workspaceTabs = vi.fn()
const send = vi.fn()
const navigate = vi.fn()
const liveJobs: FactoryJob[] = []
const destinations = ['manufacture', 'api', 'account'].map((id) => ({
  workspace: { id, defaultScope: 'global' },
}))
const invalidate = vi.fn()
const refresh = vi.fn()
const pending = signal(0)

const actions = {
  canOpen: vi.fn((_project: HomeProjectEntry) => true),
  canDuplicateToLibrary: vi.fn((_project: HomeProjectEntry) => true),
  canRename: vi.fn((project: HomeProjectEntry) => project.readWriteAccess),
  rename: vi.fn(async (_project: HomeProjectEntry, _name: string) => {}),
  canDelete: vi.fn((_project: HomeProjectEntry) => true),
  delete: vi.fn(async (_project: HomeProjectEntry) => {}),
  watchRemoteThumbnail: vi.fn(),
  pendingActions: signal(new Map<string, string>()),
}
const libraries = {
  currentSignal: signal([
    { type: 'directory', title: 'Local', path: '/projects' },
  ]),
}
const settings = { current: signal({ app: { libraries } }) }
const types = new Map([
  [
    'cloud',
    {
      homeSection: { title: 'Cloud' },
      operations: { refresh: { run: refresh } },
      libraries: [
        { id: 'personal', type: 'cloud', title: 'Personal Cloud' },
        {
          id: 'factory',
          type: 'cloud',
          title: 'Factory',
          hiddenByDefault: true,
        },
      ],
    },
  ],
])
const entries: HomeProjectEntry[] = [
  {
    id: 'a',
    name: 'Bearing',
    readWriteAccess: true,
    libraryIds: ['default-project-directory'],
    source: 'local',
    status: 'synced',
    modified: 100,
    localProjectPath: '/bearing',
    kclFileCount: 1,
  },
  {
    id: 'b',
    name: 'Hub',
    readWriteAccess: true,
    libraryIds: ['personal'],
    source: 'remote',
    status: 'cloud-only',
    modified: Date.parse('2026-12-15'),
    remoteProjectId: 'hub',
    kclFileCount: 3,
  },
]

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    commands: { send },
    registry: {
      get: (facet: unknown) => {
        if (facet === libraryProjectWorkspaceFacet) return 'manufacture-project'
        return facet === workspaceDefinitionsFacet ? destinations : []
      },
      observe: (facet: unknown) => ({
        value:
          facet === factoryJobsFacet
            ? liveJobs
            : facet === factoryJobsNoticeFacet
              ? undefined
              : facet === workspaceDefinitionsFacet
                ? destinations
                : facet === homeProjectEntriesFacet
                  ? entries
                  : facet === projectLibraryTypesFacet
                    ? types
                    : facet === homeProjectSettledLibraryIdsFacet
                      ? ['default-project-directory', 'personal']
                      : [],
      }),
      optional: (service: unknown) => {
        if (service === workspaceTabsService) return workspaceTabs()
        if (service === projectLibraryRealizationsService) return { invalidate }
        return undefined
      },
      required: (service: unknown) => {
        if (service === workspaceTabsService) return tabStore
        if (service === factoryService)
          return signal({ message: 'Checking access' })
        if (service === projectOperationsService) return { pending }
        if (service === homeProjectActionsService) return actions
        if (service === settingsService) return settings
        if (service === routerService) return { navigate }
        throw new Error('Unexpected service')
      },
    },
  }),
}))
vi.mock('@src/hooks/useProjectThumbnailUrl', () => ({
  useProjectThumbnailUrl: () => '',
}))

afterEach(() => {
  cleanup()
  liveJobs.length = 0
  actions.pendingActions.value = new Map()
  pending.value = 0
  invalidate.mockClear()
  refresh.mockReset()
  actions.canRename.mockReset()
  actions.rename.mockReset()
  actions.canDelete.mockReset()
  actions.delete.mockClear()
  actions.canOpen.mockReset()
  actions.canDuplicateToLibrary.mockReset()
  send.mockClear()
  navigate.mockReset()
  workspaceTabs.mockReset()
  projectSearchFocusRequest.value = 0
})

it('marks only the active project across project, file and global tabs', async () => {
  const activeId = signal('local')
  const local = { project: signal({ contents: { path: '/bearing' } }) }
  const cloud = {
    project: signal({
      contents: { path: '/mounted/hub' },
      storage: { projectId: 'hub' },
    }),
  }
  workspaceTabs.mockReturnValue({
    activeId,
    items: signal([
      { id: 'local', scope: 'project', opening: local },
      { id: 'file', scope: 'file', file: 'parts/bolt.kcl', opening: cloud },
      { id: 'home', scope: 'global' },
    ]),
  })
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const current = () => screen.queryByRole('button', { current: true })
  expect(current()).toHaveTextContent('Bearing')
  await act(async () => {
    activeId.value = 'file'
  })
  expect(current()).toHaveTextContent('Hub')
  await act(async () => {
    activeId.value = 'home'
  })
  expect(current()).toBeNull()
})

it('filters hidden libraries in Projects and Libraries while keeping shared entries', () => {
  entries.push(
    {
      ...entries[1],
      id: 'hidden',
      name: 'Factory part',
      libraryIds: ['factory'],
    },
    {
      ...entries[1],
      id: 'both',
      name: 'Shared part',
      libraryIds: ['factory', 'personal'],
    }
  )
  try {
    render(
      <MemoryRouter>
        <Design />
        <LibraryLinks />
      </MemoryRouter>
    )
    expect(screen.getAllByText('Shared part')).toHaveLength(2)
    expect(screen.queryByText('Factory part')).toBeNull()
  } finally {
    entries.splice(-2)
  }
})

it('filters by any checked library and keeps the controls available when all libraries are off', async () => {
  const user = userEvent.setup()
  entries.push({
    ...entries[1],
    id: 'both',
    name: 'Shared part',
    libraryIds: ['personal', 'default-project-directory'],
  })
  try {
    render(
      <MemoryRouter>
        <Design />
        <Design />
      </MemoryRouter>
    )
    const [first, second] = screen
      .getAllByRole('region', { name: 'Projects' })
      .map((region) => within(region))
    const trigger = first.getByRole('button', { name: 'Filter libraries' })
    await user.click(trigger)
    const local = await screen.findByRole('checkbox', { name: 'Local' })
    const cloud = screen.getByRole('checkbox', { name: 'Personal Cloud' })
    expect(local).toBeChecked()
    expect(cloud).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: 'Factory' })).toBeNull()
    await user.click(cloud)
    expect(first.queryByText('Hub')).toBeNull()
    expect(first.getByText('Bearing')).toBeVisible()
    expect(first.getAllByText('Shared part')).toHaveLength(1)
    expect(second.getByText('Hub')).toBeVisible()
    await user.click(local)
    expect(first.getByRole('status')).toHaveTextContent('No libraries selected')
    expect(first.queryByRole('listitem')).toBeNull()
    expect(trigger).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('checkbox')).toBeNull()
    await user.click(trigger)
    await user.click(
      await screen.findByRole('checkbox', { name: 'Personal Cloud' })
    )
    expect(first.getByText('Hub')).toBeVisible()
    expect(first.getByText('Shared part')).toBeVisible()
    expect(first.queryByText('Bearing')).toBeNull()
  } finally {
    entries.pop()
  }
})

it('applies library filters alongside search and sorting', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const search = screen.getByRole('searchbox')
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  await user.selectOptions(sort, 'name')
  await user.type(search, 'Hub')
  await user.click(screen.getByRole('button', { name: 'Filter libraries' }))
  await user.click(
    await screen.findByRole('checkbox', { name: 'Personal Cloud' })
  )
  expect(screen.getByRole('status')).toHaveTextContent('No matching projects')
  expect(search).toHaveValue('Hub')
  expect(sort).toHaveValue('name')
  await user.keyboard(' ')
  expect(screen.getByText('Hub')).toBeVisible()
})

function projectActionsMenu() {
  return screen.getByRole('button', { name: 'More project actions' })
}

function projectAction(name: string) {
  fireEvent.click(projectActionsMenu())
  return screen.getByRole('menuitem', { name })
}

it('opens the selected project in its library from the actions menu', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  await user.click(screen.getByRole('button', { name: /Hub/ }))
  await user.click(projectActionsMenu())
  expect(
    screen.getAllByRole('menuitem').map((item) => item.textContent)
  ).toEqual(['Rename Project', 'Manage in Libraries...', 'Delete Project'])
  await user.click(
    screen.getByRole('menuitem', { name: 'Manage in Libraries...' })
  )
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/library/personal', {
    state: {
      workspaceTabId: expect.stringMatching(/^home:/),
      focusProjectId: 'b',
    },
  })
  expect(screen.queryByRole('menu')).toBeNull()
})

it('expands one project at a time and prefills only that source for duplication', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const hub = screen.getByRole('button', { name: /Hub/ })
  const bearing = screen.getByRole('button', { name: /Bearing/ })
  expect(screen.queryByText('Duplicate Project')).toBeNull()
  expect(screen.queryByText('Open Project')).toBeNull()
  await user.click(bearing)
  expect(bearing).toHaveAttribute('aria-expanded', 'true')
  hub.focus()
  await user.keyboard('{Enter}')
  expect(hub).toHaveAttribute('aria-expanded', 'true')
  expect(bearing).toHaveAttribute('aria-expanded', 'false')
  expect(navigate).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  await user.tab()
  expect(projectActionsMenu()).toHaveFocus()
  await user.tab()
  expect(
    screen.getByRole('button', { name: 'Duplicate Project' })
  ).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(send).toHaveBeenCalledWith({
    type: 'Find and select command',
    data: {
      groupId: 'projects',
      name: 'Duplicate project',
      argDefaultValues: { project: 'b' },
    },
  })
  expect(navigate).not.toHaveBeenCalled()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Open Project' })).toHaveFocus()
  await user.click(hub)
  expect(hub).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('Duplicate Project')).toBeNull()
  expect(screen.queryByText('Open Project')).toBeNull()
})

it.each([
  ['Bearing', '/local/%2Fbearing'],
  ['Hub', '/project/hub'],
])(
  'opens %s once on double-click without toggling the row twice',
  async (name, href) => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <Design />
      </MemoryRouter>
    )
    const row = screen.getByRole('button', { name: new RegExp(name) })
    await user.dblClick(row)
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(href, {
      state: { newWorkspaceTab: true },
    })
    expect(row).toHaveAttribute('aria-expanded', 'true')
  }
)

it('uses the workspace project destination for the button and double-click', async () => {
  const openProject = vi.fn()
  workspaceTabs.mockReturnValue({
    activeId: signal('home'),
    items: signal([]),
    openProject,
  })
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Bearing/ }))
  await user.click(screen.getByRole('button', { name: 'Open Project' }))
  expect(openProject).toHaveBeenCalledWith(entries[0], 'manufacture-project')
  await user.dblClick(screen.getByRole('button', { name: /Hub/ }))
  expect(openProject).toHaveBeenCalledWith(entries[1], 'manufacture-project')
  expect(openProject).toHaveBeenCalledTimes(2)
})

it('opens the original project when expansion moves an action under the pointer', () => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /Hub/ }), { detail: 1 })
  fireEvent.click(projectActionsMenu(), {
    detail: 2,
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(navigate).toHaveBeenCalledWith('/project/hub', {
    state: { newWorkspaceTab: true },
  })
})

it('renames the expanded project inline without opening it and cancels with Escape', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  expect(screen.queryByRole('button', { name: 'Rename project' })).toBeNull()
  await user.click(screen.getByRole('button', { name: /Hub/ }))
  await user.click(projectAction('Rename Project'))
  const field = screen.getByRole('textbox', { name: 'Project name' })
  expect(field).toHaveFocus()
  expect(field).toHaveValue('Hub')
  await user.keyboard('Discarded{Escape}')
  expect(screen.queryByRole('textbox', { name: 'Project name' })).toBeNull()
  expect(actions.rename).not.toHaveBeenCalled()
  await user.click(projectAction('Rename Project'))
  await user.keyboard('   {Enter}')
  expect(actions.rename).not.toHaveBeenCalled()
  const input = screen.getByRole('textbox', { name: 'Project name' })
  expect(input).toBeInvalid()
  await user.clear(input)
  await user.type(input, 'Rotor{Enter}')
  expect(actions.rename).toHaveBeenCalledExactlyOnceWith(entries[1], 'Rotor')
  expect(screen.queryByRole('textbox', { name: 'Project name' })).toBeNull()
  expect(screen.getByRole('button', { name: /Hub/ })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(navigate).not.toHaveBeenCalled()
})

it('rechecks project permissions before saving an inline rename', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  await user.click(screen.getByRole('button', { name: /Bearing/ }))
  await user.click(projectAction('Rename Project'))
  await user.keyboard('Wheel')
  actions.canRename.mockReturnValue(false)
  await user.click(screen.getByRole('button', { name: 'Rename project' }))
  expect(actions.rename).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox', { name: 'Project name' })).toBeInvalid()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(projectAction('Rename Project')).toBeDisabled()
})

it('checks opening permissions and destination availability independently', () => {
  actions.canOpen.mockImplementation((project) => project.id !== 'a')
  actions.canDuplicateToLibrary.mockImplementation(
    (project) => project.id === 'a'
  )
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /Bearing/ }))
  fireEvent.click(screen.getByRole('button', { name: /Bearing/ }), {
    detail: 2,
  })
  expect(navigate).not.toHaveBeenCalled()
  expect(actions.canOpen).toHaveBeenCalledWith(entries[0])
  expect(screen.getByRole('button', { name: 'Open Project' })).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Duplicate Project' })
  ).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: /Hub/ }))
  const duplicate = screen.getByRole('button', { name: 'Duplicate Project' })
  expect(duplicate).toBeDisabled()
  expect(duplicate).toHaveAccessibleDescription(
    'No destination library is available.'
  )
  fireEvent.click(duplicate)
  expect(send).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Open Project' })).toBeEnabled()
})

it('requires confirmation to delete the expanded project and allows cancellation', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  expect(screen.queryByRole('button', { name: 'Delete Project' })).toBeNull()
  await user.click(screen.getByRole('button', { name: /Hub/ }))
  const trash = projectAction('Delete Project')
  expect(trash).toHaveTextContent('Delete Project')
  await user.click(trash)
  const dialog = await screen.findByRole('dialog', { name: 'Delete Project' })
  expect(dialog).toHaveTextContent('permanently delete the project "Hub"')
  expect(actions.delete).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(actions.delete).not.toHaveBeenCalled()
  await user.click(projectAction('Delete Project'))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(actions.delete).toHaveBeenCalledExactlyOnceWith(entries[1])
  expect(navigate).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps deletion disabled for a protected project', () => {
  actions.canDelete.mockReturnValue(false)
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /Bearing/ }))
  const trash = projectAction('Delete Project')
  expect(trash).toBeDisabled()
  fireEvent.click(trash)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(actions.delete).not.toHaveBeenCalled()
})

it('refreshes just the visible libraries while preserving the search and guarding repeat clicks', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const search = screen.getByRole('searchbox')
  await user.type(search, 'Hub')
  const button = screen.getByRole('button', { name: 'Refresh projects' })
  await user.tab()
  expect(button).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Filter libraries' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Import Project' })).toHaveFocus()
  act(() => {
    pending.value = 1
  })
  expect(button).toBeDisabled()
  act(() => {
    pending.value = 0
  })
  await user.click(button)
  expect(button).toBeDisabled()
  expect(invalidate).toHaveBeenCalledExactlyOnceWith({
    libraryId: 'default-project-directory',
  })
  expect(refresh).toHaveBeenCalledExactlyOnceWith({
    library: expect.objectContaining({ id: 'personal' }),
  })
  expect(search).toHaveValue('Hub')
})

it('disables all row actions while a project is busy and restores them when it is ready', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const hub = screen.getByRole('button', { name: /Hub/ })
  await user.click(hub)
  const open = screen.getByRole('button', { name: 'Open Project' })
  const duplicate = screen.getByRole('button', { name: 'Duplicate Project' })
  act(() => {
    actions.pendingActions.value = new Map([['b', 'Deleting']])
  })
  expect(screen.getByText('Deleting')).toBeVisible()
  expect(hub).toHaveAccessibleName(/Deleting/)
  fireEvent.click(hub, { detail: 2 })
  expect(navigate).not.toHaveBeenCalled()
  expect(projectAction('Rename Project')).toBeDisabled()
  expect(hub).toHaveAccessibleDescription(
    'Wait for the current project action to finish.'
  )
  expect(open).toBeDisabled()
  expect(duplicate).toBeDisabled()
  expect(
    screen.getByRole('menuitem', { name: 'Delete Project' })
  ).toBeDisabled()
  act(() => {
    actions.pendingActions.value = new Map()
  })
  expect(open).toBeEnabled()
  expect(duplicate).toBeEnabled()
})

it('prevents repeat activation until workspace navigation settles', async () => {
  const pending = Promise.withResolvers<undefined>()
  navigate.mockReturnValueOnce(pending.promise)
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /Hub/ }))
  const open = screen.getByRole('button', { name: 'Open Project' })
  fireEvent.click(open)
  expect(open).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Duplicate Project' })
  ).toBeDisabled()
  fireEvent.click(open)
  const hub = screen.getByRole('button', { name: /Hub/ })
  fireEvent.click(hub)
  await userEvent.setup().dblClick(hub)
  expect(navigate).toHaveBeenCalledTimes(1)
  expect(navigate).toHaveBeenCalledWith('/project/hub', {
    state: { newWorkspaceTab: true },
  })
  await act(async () => {
    pending.resolve(undefined)
  })
  expect(screen.getByRole('button', { name: 'Open Project' })).toBeEnabled()
})

it('allows opening view-only cloud projects and surfaces sync and shared history warnings', () => {
  entries.push(
    { ...entries[1], name: 'Readonly', id: 'readonly', readWriteAccess: false },
    {
      ...entries[0],
      name: 'Copy',
      id: 'copy',
      duplicateProjectIdPaths: ['/other'],
      syncFailure: { message: 'Upload failed', at: '2026-12-15T00:00:00Z' },
    }
  )
  try {
    render(
      <MemoryRouter>
        <Design />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: /Readonly.*View-only/ }))
    expect(screen.getByRole('button', { name: 'Open Project' })).toBeEnabled()
    const copy = screen.getByRole('button', { name: /Copy/ })
    expect(projectAction('Rename Project')).toBeDisabled()
    expect(copy).toHaveAccessibleName(/Cloud sync blocked.*Shared history/)
    expect(copy).toHaveAccessibleDescription(/Upload failed/)
  } finally {
    entries.splice(-2)
  }
})

it('routes project search to the focused Area, falling back to the first project search', () => {
  render(
    <MemoryRouter>
      <ListSearch label="Search recent chats" query="" onChange={vi.fn()} />
      <div data-area-id="first">
        <Design />
      </div>
      <div data-area-id="second">
        <Design />
      </div>
      <div data-area-id="legacy">
        <ProjectSearchBar setQuery={vi.fn()} />
      </div>
    </MemoryRouter>
  )
  const [first, second] = screen.getAllByRole('searchbox', {
    name: 'Search projects',
  })
  const focusSearch = () =>
    act(() => {
      projectSearchFocusRequest.value += 1
    })
  screen.getByRole('searchbox', { name: 'Search recent chats' }).focus()
  focusSearch()
  expect(first).toHaveFocus()
  screen.getAllByRole('button', { name: 'Create Project' })[1].focus()
  focusSearch()
  expect(second).toHaveFocus()
  const legacy = screen.getByPlaceholderText('Search projects')
  legacy.focus()
  focusSearch()
  expect(legacy).toHaveFocus()
})

it('lists the latest library projects first and opens local workspaces on request', async () => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const [hub, bearing] = screen.getAllByRole('listitem')
  expect(hub.textContent).toContain('Hub3 files')
  expect(within(hub).getByText('Cloud')).toBeTruthy()
  expect(within(hub).getByText('Edited')).toBeVisible()
  expect(within(hub).getByRole('time')).toHaveAttribute(
    'datetime',
    new Date('2026-12-15').toISOString()
  )
  expect(within(bearing).getByText('Local')).toBeTruthy()
  expect(within(bearing).getByText('Synced')).toBeTruthy()
  expect(bearing.textContent).toContain('Bearing1 file')
  const user = userEvent.setup()
  await user.click(within(bearing).getByRole('button'))
  await user.click(
    within(bearing).getByRole('button', { name: 'Open Project' })
  )
  expect(navigate).toHaveBeenCalledWith('/local/%2Fbearing', {
    state: { newWorkspaceTab: true },
  })
})

it('previews an empty Projects Area independently and restores its projects', () => {
  render(
    <MemoryRouter>
      <Design />
      <Design />
    </MemoryRouter>
  )
  const [first, second] = screen.getAllByRole('region')
  fireEvent.change(within(first).getByRole('searchbox'), {
    target: { value: 'Hub' },
  })
  fireEvent.click(within(first).getByText('Show empty state'))
  expect(
    within(first).getByRole('heading', { name: 'Start designing with CAD.' })
  ).toBeTruthy()
  expect(within(first).queryByRole('combobox')).toBeNull()
  expect(within(first).queryByRole('searchbox')).toBeNull()
  expect(within(first).queryByText('Duplicate Project')).toBeNull()
  expect(within(first).getByText('Create Project')).toBeTruthy()
  expect(within(first).getByText('Import Project')).toBeTruthy()
  expect(within(first).queryByRole('listitem')).toBeNull()
  expect(within(second).getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(within(first).getByText('Show projects'))
  expect(within(first).getAllByRole('listitem')).toHaveLength(2)
})

it('switches the job preview for one copy at a time', () => {
  render(
    <>
      <Manufacturing />
      <Manufacturing />
    </>
  )
  fireEvent.click(screen.getAllByText('Show sample jobs')[1])
  const [empty, populated] = screen.getAllByRole('region')
  expect(within(empty).getByText('Want to manufacture a part?')).toBeTruthy()
  expect(
    within(empty)
      .getAllByRole('button')
      .map((b) => b.textContent)
  ).toEqual(['Submit a New Job', 'Manufacturing Workspace'])
  expect(within(populated).getByText('In production')).toBeTruthy()
  fireEvent.click(screen.getByText('Show sample jobs'))
  expect(screen.getAllByText('In production')).toHaveLength(2)
  fireEvent.click(screen.getAllByText('Show empty state')[0])
  expect(within(empty).queryByRole('listitem')).toBeNull()
  expect(within(populated).getByText('In production')).toBeTruthy()
})

it('opens a new global Manufacturing workspace tab from either job state', () => {
  render(<Manufacturing />)
  const openWorkspace = () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Manufacturing Workspace' })
    )
    expect(navigate).toHaveBeenLastCalledWith('/home?workspace=manufacture', {
      state: { workspaceTabId: expect.stringMatching(/^home:/) },
    })
    return navigate.mock.lastCall?.[1].state.workspaceTabId
  }
  const firstTab = openWorkspace()
  fireEvent.click(screen.getByText('Show sample jobs'))
  expect(openWorkspace()).not.toBe(firstTab)
})

it('opens real jobs and new quotes from the dashboard, keeping previews separate', () => {
  const id = '26ff3cf1-6ba5-4794-a7b6-6b0780f076de'
  liveJobs.push({
    id,
    title: 'Clamp plate',
    status: 'Quoting',
    tone: 'pending',
  })
  render(<Manufacturing />)
  expect(screen.queryByText('Fan housing')).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Clamp' },
  })
  fireEvent.click(screen.getByRole('button', { name: /Clamp plate/ }))
  fireEvent.click(screen.getByText('View Job Details'))
  expect(navigate).toHaveBeenLastCalledWith(
    '/home?workspace=manufacture&job=' + id,
    { state: { workspaceTabId: expect.stringMatching(/^home:/) } }
  )
  fireEvent.click(screen.getByText('Submit a New Job'))
  expect(navigate).toHaveBeenLastCalledWith(
    '/home?workspace=manufacture&action=new-job',
    {
      state: {
        workspaceTabId: expect.stringMatching(/^home:/),
        revealArea: {
          href: '/home?workspace=manufacture&action=new-job',
          areaId: 'factory.jobs',
          requestId: 'request',
        },
      },
    }
  )
})

it.each([
  ['Explore APIs', 'api', 'api.playground'],
  ['Create an API Token', 'api&action=new-token', 'api.tokens'],
  ['Manage API Tokens', 'api', 'api.tokens'],
  ['API Activity', 'api', 'api.usage'],
  ['AI Assistant (MCP)', 'api&guide=mcp', 'api.integrations'],
  ['Terminal (CLI)', 'api&guide=cli', 'api.integrations'],
  ['Editor Setup (LSP)', 'api&guide=lsp', 'api.integrations'],
  ['Account Settings', 'account', 'account.profile'],
  ['Billing', 'account', 'account.billing'],
])('opens the requested pane for %s inside Studio', (name, query, areaId) => {
  workspaceTabs.mockReturnValue(tabStore)
  render(<Interface />)
  fireEvent.click(screen.getByRole('button', { name }))
  const href = '/home?workspace=' + query
  expect(navigate).toHaveBeenLastCalledWith(href, {
    state: {
      workspaceTabId: expect.stringMatching(/^home:/),
      revealArea: { href, areaId, requestId: 'request' },
    },
  })
})

it('shows all projects and all matches without pagination and resets on Escape', () => {
  const extra = Array.from({ length: 11 }, (_, i) => ({
    ...entries[0],
    id: String(i),
    name: 'Plate ' + i,
    modified: i + 300,
  }))
  entries.push(...extra)
  try {
    render(
      <MemoryRouter>
        <Design />
      </MemoryRouter>
    )
    expect(screen.getAllByRole('listitem')).toHaveLength(13)
    expect(screen.getByText('Bearing')).toBeTruthy()
    const input = screen.getByRole('searchbox', {
      name: 'Search projects',
    })
    input.focus()
    fireEvent.change(input, { target: { value: ' bEaR ' } })
    expect(screen.getByRole('listitem').textContent).toContain('Bearing')
    fireEvent.change(input, { target: { value: 'missing' } })
    expect(screen.getByText('No matching projects')).toBeTruthy()
    fireEvent.change(input, { target: { value: 'plate' } })
    expect(screen.getAllByRole('listitem')).toHaveLength(11)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
    expect(screen.getAllByRole('listitem')).toHaveLength(13)
  } finally {
    entries.splice(-extra.length)
  }
})

it('filters projects by displayed dates, file counts, locations and sync status', () => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const search = screen.getByRole('searchbox', { name: 'Search projects' })
  const [hub] = screen.getAllByRole('listitem')
  const edited = within(hub).getByRole('time').textContent
  for (const [value, name] of [
    [edited, 'Hub'],
    [`Edited ${edited}`, 'Hub'],
    ['3 files', 'Hub'],
    ['  cLoUd  ', 'Hub'],
    ['1 file', 'Bearing'],
    ['local', 'Bearing'],
    ['Synced', 'Bearing'],
  ]) {
    fireEvent.change(search, { target: { value } })
    expect(screen.getByRole('listitem')).toHaveTextContent(name)
  }
})

it('sorts projects by name', () => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  expect(screen.getByDisplayValue('Recent')).toBe(sort)
  expect(screen.getAllByRole('listitem')[0].textContent).toContain('Hub')
  fireEvent.change(sort, { target: { value: 'name' } })
  expect(screen.getByDisplayValue('Alphabetical')).toBe(sort)
  expect(screen.getAllByRole('listitem')[0].textContent).toContain('Bearing')
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(screen.getAllByRole('listitem')[0].textContent).toContain('Hub')
})

it.each([
  ['Create Project', 'Create project'],
  ['Import Project', 'Import project'],
])('opens the Libraries command for %s during search', (label, name) => {
  render(
    <MemoryRouter>
      <Design />
    </MemoryRouter>
  )
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hub' } })
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(send).toHaveBeenLastCalledWith({
    type: 'Find and select command',
    data: { groupId: 'projects', name },
  })
})

it.each([false, true])(
  'offers sample creation separately from normal creation with empty preview=%s',
  async (empty) => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <Design />
      </MemoryRouter>
    )
    if (empty) await user.click(screen.getByText('Show empty state'))
    const options = screen.getByRole('button', {
      name: 'More project creation options',
    })
    await user.click(options)
    expect(
      await screen.findByRole('menuitem', {
        name: 'Create Project from Sample',
      })
    ).toBeVisible()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(send).not.toHaveBeenCalled()
    await user.click(options)
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Create Project from Sample',
      })
    )
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'Find and select command',
      data: {
        groupId: 'application',
        name: 'create-a-sample',
        argDefaultValues: { source: 'kcl-samples' },
      },
    })
    expect(screen.queryByRole('menu')).toBeNull()
  }
)

it('expands one sample job at a time and clears the selection on search', async () => {
  const user = userEvent.setup()
  render(<Manufacturing />)
  fireEvent.click(screen.getByText('Show sample jobs'))
  const fan = screen.getByRole('button', { name: /Job #1045 Fan housing/ })
  const bracket = screen.getByRole('button', { name: /Slotted bracket/ })
  const details = () =>
    screen.queryByRole('button', { name: 'View Job Details' })
  expect(details()).toBeNull()
  await user.click(fan)
  expect(fan).toHaveAttribute('aria-expanded', 'true')
  expect(details()).toHaveAttribute('aria-disabled', 'true')
  await user.click(bracket)
  expect(fan).toHaveAttribute('aria-expanded', 'false')
  expect(bracket).toHaveAttribute('aria-expanded', 'true')
  expect(details()).toBeVisible()
  await user.keyboard('{Enter}')
  expect(details()).toBeNull()
  await user.keyboard(' ')
  expect(details()).toBeVisible()
  await user.type(screen.getByRole('searchbox'), 'bracket')
  expect(details()).toBeNull()
  expect(bracket).toHaveAttribute('aria-expanded', 'false')
})

it('shows submission and update dates in order for each job', () => {
  render(<Manufacturing />)
  fireEvent.click(screen.getByText('Show sample jobs'))
  const rows = screen.getAllByRole('listitem')
  for (const row of rows) {
    expect(
      within(row)
        .getAllByRole('term')
        .map((term) => term.textContent)
    ).toEqual(['Submitted', 'Last Updated'])
  }
  expect(rows[0]).toHaveTextContent('Fan housing')
  expect(
    within(rows[0])
      .getAllByRole('time')
      .map((time) => time.getAttribute('datetime'))
  ).toEqual(['2026-12-10', '2026-12-17'])
})

it('filters jobs by every visible field and keeps the current sort when cleared', () => {
  render(<Manufacturing />)
  fireEvent.click(screen.getByText('Show sample jobs'))
  const search = screen.getByRole('searchbox', {
    name: 'Search manufacturing jobs',
  })
  const fan = screen.getAllByRole('listitem')[0]
  const [submitted, updated] = within(fan).getAllByRole('time')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'job' } })
  const filter = (value: string) =>
    fireEvent.change(search, { target: { value } })
  for (const query of [
    '  FAN  ',
    '1045',
    'Job #1045',
    'in PRODUCTION',
    submitted.textContent,
    updated.textContent,
  ]) {
    filter(query)
    expect(screen.getByRole('listitem')).toHaveTextContent('Fan housing')
  }
  filter('missing')
  expect(screen.getByRole('status')).toHaveTextContent('No matching jobs')
  expect(screen.queryByRole('listitem')).toBeNull()
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(search).toHaveValue('')
  const rows = screen.getAllByRole('listitem')
  expect(rows).toHaveLength(3)
  expect(rows[0]).toHaveTextContent('#1048')
})

it('sorts jobs by update date, name and numeric job number in either direction', () => {
  render(<Manufacturing />)
  fireEvent.click(screen.getByText('Show sample jobs'))
  const first = () => screen.getAllByRole('listitem')[0].textContent
  const sort = screen.getByRole('combobox', { name: 'Sort by' })
  expect(first()).toContain('Fan housing')
  fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }))
  expect(first()).toContain('Bearing mount')
  fireEvent.change(sort, { target: { value: 'name' } })
  expect(first()).toContain('Bearing mount')
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(first()).toContain('Slotted bracket')
  fireEvent.change(sort, { target: { value: 'job' } })
  expect(first()).toContain('#1048')
  fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }))
  expect(first()).toContain('#1039')
})
