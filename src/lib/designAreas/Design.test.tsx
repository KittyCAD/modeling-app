import { stepConversionService } from '@src/lib/zookeeper/registry/contract'
import type { Conversion } from '@src/lib/zookeeper/stepConversion'
import { TestNavigation } from '@src/test-setup/navigation'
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
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { ListSearch } from '@src/lib/designAreas/ListSearch'
import Projects from '@src/lib/designAreas/Design'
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
import { routerService } from '@src/lib/navigation/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { projectSearchFocusRequest } from '@src/lib/searchFocusRequests'
import { signal } from '@preact/signals-core'
import { ProjectSearchBar } from '@src/components/ProjectSearchBar'
import Libraries from '@src/lib/home/Libraries'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'

const userIdentity = signal({ id: 'first' })

vi.mock('@src/hooks/useProjectStatus', () => ({
  useProjectStatuses: () => new Map(),
}))
vi.mock('@src/components/AppProjectCard/AppProjectCard', () => ({
  default: ({ project }: { project: HomeProjectEntry }) => (
    <span>{project.name}</span>
  ),
}))

const tabStore = {
  activeId: signal(undefined),
  openProject: vi.fn(),
  openLibraries: vi.fn(async () => {}),
  selection: signal(undefined),
  items: signal([]),
  requestArea: (href: string, areaId: string) => ({
    href,
    areaId,
    requestId: 'request',
  }),
}
const convert = vi.fn<(target: Conversion) => void>()
const workspaceTabs = vi.fn()
const send = vi.fn()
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
      type: 'cloud',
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
    auth: { useToken: () => undefined },
    projectLibraries: {},
    projectOperations: { pending },
    settings: {
      useSettings: () => ({
        app: { libraries: { current: libraries.currentSignal.value } },
      }),
    },
    registry: {
      get: (facet: unknown) => {
        if (facet === homeProjectEntriesFacet) return entries
        return facet === workspaceDefinitionsFacet ? destinations : []
      },
      observe: (facet: unknown) => ({
        value:
          facet === workspaceDefinitionsFacet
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
        if (service === stepConversionService) return { convert }
        if (service === homeProjectActionsService) return actions
        if (service === authService) return { user: userIdentity }
        if (service === workspaceTabsService) return workspaceTabs()
        if (service === routerService)
          return { selection: signal({ shell: { base: '/' }, options: [] }) }
        if (service === projectLibraryRealizationsService) return { invalidate }
        return undefined
      },
      required: (service: unknown) => {
        if (service === workspaceTabsService) return workspaceTabs() ?? tabStore
        if (service === projectOperationsService) return { pending }
        if (service === homeProjectActionsService) return actions
        if (service === settingsService) return settings
        if (service === cloudStorageService) return {}
        if (service === routerService)
          return {
            navigate: vi.fn(),
            selection: signal({ shell: { base: '/project' }, options: [] }),
          }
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
  convert.mockClear()
  tabStore.openProject.mockReset()
  tabStore.openLibraries.mockClear()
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
    selection: signal(undefined),
    items: signal([
      { id: 'local', scope: 'project', opening: local },
      { id: 'file', scope: 'project', file: 'parts/bolt.kcl', opening: cloud },
      { id: 'home', scope: 'global' },
    ]),
  })
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
      <TestNavigation>
        <Projects />
        <Libraries />
      </TestNavigation>
    )
    expect(screen.getAllByText('Shared part')).toHaveLength(2)
    expect(screen.queryByText('Factory part')).toBeNull()
  } finally {
    entries.splice(-2)
  }
})

it('keeps the Libraries preview for a whitespace-only search', () => {
  workspaceTabs.mockReturnValue({
    ...tabStore,
    activeId: signal('libraries'),
    items: signal([{ id: 'libraries', scope: 'global', query: signal('') }]),
  })
  const extra = Array.from({ length: 7 }, (_, i) => ({
    ...entries[1],
    id: String(i),
    name: 'Plate ' + i,
  }))
  entries.push(...extra)
  onTestFinished(() => {
    entries.splice(-extra.length)
  })
  render(
    <TestNavigation>
      <Libraries />
    </TestNavigation>
  )

  const search = screen.getByPlaceholderText(/Search projects/)
  const preview = screen.getByRole('link', { name: 'View all 8 projects' })
  fireEvent.change(search, { target: { value: ' ' } })
  expect(search).toHaveValue(' ')
  expect(preview).toBeInTheDocument()
  fireEvent.change(search, { target: { value: 'Plate' } })
  expect(screen.getAllByText(/^Plate /)).toHaveLength(7)
})

it('opens the registered Libraries workspace from the project filter', async () => {
  const user = userEvent.setup()
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  await user.click(screen.getByRole('button', { name: 'Filter libraries' }))
  await user.click(await screen.findByText('Manage Libraries...'))
  expect(tabStore.openLibraries).toHaveBeenCalledExactlyOnceWith()
})

it('restores project filters only in the same tab, area and account', async () => {
  const user = userEvent.setup()
  const first = { get: vi.fn() }
  const open = (arrangement: typeof first, id = 'left') =>
    render(
      <TestNavigation>
        <Projects placement={{ arrangement, id }} />
      </TestNavigation>
    )
  const search = () =>
    screen.getByRole('searchbox', { name: 'Search projects' })
  const menu = () => screen.getByRole('button', { name: 'Filter libraries' })
  const local = () => screen.getByRole('checkbox', { name: 'Local' })
  const original = open(first)
  await user.type(search(), 'Hub')
  await user.click(menu())
  await user.click(local())
  await user.keyboard('{Escape}')
  original.unmount()
  onTestFinished(() => {
    userIdentity.value = { id: 'first' }
  })
  userIdentity.value = { id: 'second' }
  const second = open(first)
  expect(search()).toHaveValue('')
  expect(screen.getByText('Bearing')).toBeVisible()
  second.unmount()
  userIdentity.value = { id: 'first' }

  for (const view of [
    () => open(first, 'right'),
    () => open({ get: vi.fn() }),
  ]) {
    const other = view()
    expect(search()).toHaveValue('')
    expect(screen.getByText('Bearing')).toBeVisible()
    other.unmount()
  }

  const restored = open(first)
  expect(search()).toHaveValue('Hub')
  expect(screen.getByText('Hub')).toBeVisible()
  await user.clear(search())
  expect(screen.queryByText('Bearing')).toBeNull()
  await user.click(menu())
  expect(local()).not.toBeChecked()
  await user.click(local())
  await user.keyboard('{Escape}')
  restored.unmount()
  open(first)
  expect(search()).toHaveValue('')
  expect(screen.getByText('Bearing')).toBeVisible()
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
      <TestNavigation>
        <Projects />
        <Projects />
      </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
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

it('opens project actions on right-click without selecting or opening the project', async () => {
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  fireEvent.contextMenu(screen.getByRole('button', { name: /Bearing/ }))
  expect(
    await screen.findByRole('menuitem', { name: 'Convert to KCL' })
  ).toBeEnabled()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Convert to KCL' }))
  expect(convert).toHaveBeenCalledOnce()
  const [target] = convert.mock.calls[0]
  expect(target.isCurrent()).toBe(true)
  const original = entries[0]
  try {
    entries[0] = { ...original, readWriteAccess: false }
    expect(target.isCurrent()).toBe(false)
    expect(
      await target.start('Reconstruct', new File(['data'], 'bearing.step'))
    ).toBe(false)
  } finally {
    entries[0] = original
  }
  expect(tabStore.openProject).not.toHaveBeenCalled()
})

it('opens the selected project in its library from the actions menu', async () => {
  const user = userEvent.setup()
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  await user.click(screen.getByRole('button', { name: /Hub/ }))
  await user.click(projectActionsMenu())
  expect(
    screen.getAllByRole('menuitem').map((item) => item.textContent)
  ).toEqual([
    'Convert to KCL',
    'Rename Project',
    'Manage in Libraries...',
    'Delete Project',
  ])
  await user.click(
    screen.getByRole('menuitem', { name: 'Manage in Libraries...' })
  )
  expect(tabStore.openLibraries).toHaveBeenCalledExactlyOnceWith({
    libraryId: 'personal',
    projectId: 'b',
  })
  expect(screen.queryByRole('menu')).toBeNull()
})

it('expands one project at a time and prefills only that source for duplication', async () => {
  const user = userEvent.setup()
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  const hub = screen.getByRole('button', { name: /Hub/ })
  const bearing = screen.getByRole('button', { name: /Bearing/ })
  expect(screen.queryByText('Duplicate Project')).toBeNull()
  expect(screen.queryByText('Open in new tab')).toBeNull()
  await user.click(bearing)
  expect(bearing).toHaveAttribute('aria-expanded', 'true')
  hub.focus()
  await user.keyboard('{Enter}')
  expect(hub).toHaveAttribute('aria-expanded', 'true')
  expect(bearing).toHaveAttribute('aria-expanded', 'false')
  expect(tabStore.openProject).not.toHaveBeenCalled()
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
  expect(tabStore.openProject).not.toHaveBeenCalled()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Open in new tab' })).toHaveFocus()
  await user.click(hub)
  expect(hub).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('Duplicate Project')).toBeNull()
  expect(screen.queryByText('Open in new tab')).toBeNull()
})

it.each([
  ['Bearing', entries[0]],
  ['Hub', entries[1]],
])(
  'opens %s once on double-click without toggling the row twice',
  async (name, entry) => {
    const user = userEvent.setup()
    render(
      <TestNavigation>
        <Projects />
      </TestNavigation>
    )
    const row = screen.getByRole('button', { name: new RegExp(name) })
    await user.dblClick(row)
    expect(tabStore.openProject).toHaveBeenCalledExactlyOnceWith(entry)
    expect(row).toHaveAttribute('aria-expanded', 'true')
  }
)

it.each(['ctrlKey', 'metaKey'])(
  'opens a separate project tab on %s click without selecting in place',
  (key) => {
    const openProject = vi.fn()
    const selectProject = vi.fn()
    workspaceTabs.mockReturnValue({
      ...tabStore,
      activeId: signal('home'),
      projectDestination: 'project',
      openProject,
      selectProject,
    })
    render(
      <TestNavigation>
        <Projects />
      </TestNavigation>
    )
    const button = screen.getByRole('button', { name: /Bearing/ })
    fireEvent.click(button, { [key]: true })
    expect(openProject).toHaveBeenCalledExactlyOnceWith(entries[0])
    expect(selectProject).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('aria-expanded', 'false')
  }
)

it.each([
  {
    name: 'Bearing',
    entry: entries[0],
    storage: { type: 'local', path: '/bearing' },
  },
  {
    name: 'Hub',
    entry: entries[1],
    storage: { type: 'cloud', projectId: 'hub' },
  },
])(
  'labels a return to $name only while a reusable tab exists',
  async ({ name, entry, storage }) => {
    const project = { contents: { path: '/bearing' }, storage }
    const tab = {
      id: 'project-tab:working',
      scope: 'project',
      href: '/project/hub?file=part.kcl&workspace=manufacture',
      opening: { project: signal(project) },
    }
    const others = [
      { ...tab, id: 'independent-tab:part' },
      { ...tab, id: 'preview', href: '/project/hub?workspace=home.preview' },
      {
        ...tab,
        id: 'revision',
        opening: {
          project: signal({ ...project, version: { origin: storage } }),
        },
      },
    ]
    const items = signal([tab, ...others])
    workspaceTabs.mockReturnValue({
      ...tabStore,
      activeId: signal('home'),
      items,
    })
    render(
      <TestNavigation>
        <Projects />
      </TestNavigation>
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: new RegExp(name) }))
    const action = screen.getByRole('button', { name: 'Switch to tab' })
    action.focus()
    await user.keyboard('{Enter}')
    expect(tabStore.openProject).toHaveBeenCalledExactlyOnceWith(entry)
    act(() => {
      items.value = others
    })
    expect(
      screen.getByRole('button', { name: 'Open in new tab' })
    ).toBeEnabled()
  }
)

it('delegates both the button and double-click to the workspace', async () => {
  const openProject = vi.fn()
  workspaceTabs.mockReturnValue({
    activeId: signal('home'),
    items: signal([]),
    selection: signal(undefined),
    openProject,
  })
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Bearing/ }))
  await user.click(screen.getByRole('button', { name: 'Open in new tab' }))
  expect(openProject).toHaveBeenCalledWith(entries[0])
  await user.dblClick(screen.getByRole('button', { name: /Hub/ }))
  expect(openProject).toHaveBeenCalledWith(entries[1])
  expect(openProject).toHaveBeenCalledTimes(2)
})

it('opens the original project when expansion moves an action under the pointer', () => {
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  fireEvent.click(screen.getByRole('button', { name: /Hub/ }), { detail: 1 })
  fireEvent.click(projectActionsMenu(), {
    detail: 2,
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(tabStore.openProject).toHaveBeenCalledWith(entries[1])
})

it('renames the expanded project inline without opening it and cancels with Escape', async () => {
  const user = userEvent.setup()
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
  expect(tabStore.openProject).not.toHaveBeenCalled()
})

it('keeps a refreshed project title when an untouched rename is submitted', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<Projects />, { wrapper: TestNavigation })
  await user.click(screen.getByRole('button', { name: /Hub/ }))
  await user.click(projectAction('Rename Project'))

  const original = entries[1]
  onTestFinished(() => {
    entries[1] = original
  })
  entries[1] = { ...original, title: 'Flange 2' }
  rerender(<Projects />)
  await user.keyboard('{Enter}')

  expect(actions.rename).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox', { name: 'Project name' })).toBeNull()
  expect(screen.getByRole('button', { name: /Flange 2/ })).toBeInTheDocument()
})

it('rechecks project permissions before saving an inline rename', async () => {
  const user = userEvent.setup()
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  fireEvent.click(screen.getByRole('button', { name: /Bearing/ }))
  fireEvent.click(screen.getByRole('button', { name: /Bearing/ }), {
    detail: 2,
  })
  expect(tabStore.openProject).not.toHaveBeenCalled()
  expect(actions.canOpen).toHaveBeenCalledWith(entries[0])
  expect(screen.getByRole('button', { name: 'Open in new tab' })).toBeDisabled()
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
  expect(screen.getByRole('button', { name: 'Open in new tab' })).toBeEnabled()
})

it('requires confirmation to delete the expanded project and allows cancellation', async () => {
  const user = userEvent.setup()
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
  expect(tabStore.openProject).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps deletion disabled for a protected project', () => {
  actions.canDelete.mockReturnValue(false)
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  const hub = screen.getByRole('button', { name: /Hub/ })
  await user.click(hub)
  const open = screen.getByRole('button', { name: 'Open in new tab' })
  const duplicate = screen.getByRole('button', { name: 'Duplicate Project' })
  act(() => {
    actions.pendingActions.value = new Map([['b', 'Deleting']])
  })
  expect(screen.getByText('Deleting')).toBeVisible()
  expect(hub).toHaveAccessibleName(/Deleting/)
  fireEvent.click(hub, { detail: 2 })
  expect(tabStore.openProject).not.toHaveBeenCalled()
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
  tabStore.openProject.mockReturnValueOnce(pending.promise)
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  fireEvent.click(screen.getByRole('button', { name: /Hub/ }))
  const open = screen.getByRole('button', { name: 'Open in new tab' })
  fireEvent.click(open)
  expect(open).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Duplicate Project' })
  ).toBeDisabled()
  fireEvent.click(open)
  const hub = screen.getByRole('button', { name: /Hub/ })
  fireEvent.click(hub)
  await userEvent.setup().dblClick(hub)
  expect(tabStore.openProject).toHaveBeenCalledTimes(1)
  expect(tabStore.openProject).toHaveBeenCalledWith(entries[1])
  await act(async () => {
    pending.resolve(undefined)
  })
  expect(screen.getByRole('button', { name: 'Open in new tab' })).toBeEnabled()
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
      <TestNavigation>
        <Projects />
      </TestNavigation>
    )
    fireEvent.click(screen.getByRole('button', { name: /Readonly.*View-only/ }))
    expect(
      screen.getByRole('button', { name: 'Open in new tab' })
    ).toBeEnabled()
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
    <TestNavigation>
      <ListSearch label="Search recent chats" query="" onChange={vi.fn()} />
      <div data-area-id="first">
        <Projects />
      </div>
      <div data-area-id="second">
        <Projects />
      </div>
      <div data-area-id="legacy">
        <ProjectSearchBar setQuery={vi.fn()} />
      </div>
    </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
    within(bearing).getByRole('button', { name: 'Open in new tab' })
  )
  expect(tabStore.openProject).toHaveBeenCalledWith(entries[0])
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
      <TestNavigation>
        <Projects />
      </TestNavigation>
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

it.each([
  ['Café washers', 'Cafe\u0301 washers'],
  ['E\u0301querre de montage', 'ÉQUERRE DE MONTAGE'],
])('finds canonically equivalent spellings of %s', (title, query) => {
  entries.push({ ...entries[1], id: 'accented', name: 'sample', title })
  onTestFinished(() => {
    entries.pop()
  })
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  const search = screen.getByRole('searchbox', { name: 'Search projects' })
  fireEvent.change(search, { target: { value: '  ' + query + '  ' } })
  expect(screen.getByRole('listitem')).toHaveTextContent(title)
  fireEvent.change(search, { target: { value: 'Cafe washers' } })
  expect(screen.queryByRole('listitem')).toBeNull()
})

it('filters projects by displayed dates, file counts, locations and sync status', () => {
  render(
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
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
    <TestNavigation>
      <Projects />
    </TestNavigation>
  )
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hub' } })
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(send).toHaveBeenLastCalledWith({
    type: 'Find and select command',
    data: { groupId: 'projects', name },
  })
})

it.each([false, true])(
  'offers sample creation separately from normal creation with empty library=%s',
  async (empty) => {
    if (empty) {
      const originals = entries.splice(0)
      onTestFinished(() => {
        entries.push(...originals)
      })
    }
    const user = userEvent.setup()
    render(
      <TestNavigation>
        <Projects />
      </TestNavigation>
    )
    if (empty) {
      expect(
        screen.getByRole('button', { name: 'Create CAD Project' })
      ).toBeVisible()
      screen.getByRole('button', { name: 'Import Project' }).focus()
      await user.tab()
      expect(screen.getByRole('button', { name: 'Samples' })).toHaveFocus()
      await user.keyboard('{Enter}')
    } else {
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
    }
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
