import { createArrangement, type Workspace } from '@src/lib/workspaces/layout'
import { area } from '@src/lib/workspaces/presets'
import { signal } from '@preact/signals-core'
import {
  settingsService,
  type SettingsRegistryService,
} from '@src/registry/contracts/settings'
import {
  projectOperationsService,
  type ProjectOperationsService,
} from '@src/registry/contracts/fileOperations'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { contribute, provide, Registry } from 'plankton'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { withHomeProjectActionStatus } from '@src/lib/homeProjectActions'
import Projects from '@src/lib/designAreas/Design'
import {
  CLOUD_PROJECT_LIBRARY_TYPE,
  DIRECTORY_PROJECT_LIBRARY_TYPE,
} from '@src/lib/projectLibraries'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import {
  type ProjectCatalogEntry,
  projectCatalogEntriesFacet,
  settledProjectLibraryIdsFacet,
} from '@src/lib/projectLibraries/registry/catalog'
import { homeProjectActionsService } from '@src/lib/homeProjects/registry/contract'
import {
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
} from '@src/lib/projectLibraries/registry/contract'

vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    commands: { send: vi.fn() },
    fileOperations: { readFile: vi.fn() },
  }),
}))

const selectProject = vi.fn<() => Promise<void>>()
const openProject = vi.fn<() => Promise<void>>()
const refreshCloud = vi.fn<() => Promise<undefined>>()
const invalidate = vi.fn()
const canOpen = vi.fn((entry: ProjectCatalogEntry) =>
  Boolean(entry.localProjectPath || entry.remoteProjectId)
)
let registry: Registry
const local = {
  id: 'shop',
  title: 'Shop folder',
  type: DIRECTORY_PROJECT_LIBRARY_TYPE,
  path: '/Parts',
}
const cloud = {
  id: 'cloud',
  title: 'Personal Cloud',
  type: CLOUD_PROJECT_LIBRARY_TYPE,
  path: '/virtual',
}
const entries: ProjectCatalogEntry[] = [
  {
    id: 'local:bracket',
    source: 'local',
    status: 'local',
    name: 'Angle bracket',
    kclFileCount: 2,
    localProjectPath: '/Parts/Angle bracket',
    libraryIds: [local.id],
    readWriteAccess: true,
    modified: 1,
  },
  {
    id: 'remote:case',
    source: 'remote',
    status: 'cloud-only',
    name: 'Vent case',
    kclFileCount: 1,
    remoteProjectId: 'case-id',
    libraryIds: [cloud.id],
    readWriteAccess: false,
    modified: 2,
  },
]
beforeEach(async () => {
  vi.clearAllMocks()
  openProject.mockResolvedValue(undefined)
  refreshCloud.mockResolvedValue(undefined)
  const tabs = createWorkspaceTabs()
  registry = new Registry()
  await registry.configure([
    provide(settingsService, {
      current: signal({ app: { libraries: { currentSignal: signal([]) } } }),
    } as unknown as SettingsRegistryService),
    provide(projectOperationsService, {
      pending: signal(0),
    } as unknown as ProjectOperationsService),
    contribute(projectCatalogEntriesFacet, () => entries),
    contribute(settledProjectLibraryIdsFacet, () => [local.id, cloud.id]),
    contribute(projectLibraryTypesFacet, () => ({
      type: local.type,
      title: local.title,
      libraries: [local],
    })),
    contribute(projectLibraryTypesFacet, () => ({
      type: cloud.type,
      title: cloud.title,
      homeSection: { title: 'Cloud' },
      libraries: [cloud],
      operations: { refresh: { run: refreshCloud } },
    })),
    provide(projectLibraryRealizationsService, {
      invalidate,
    }),
    provide(
      workspaceTabsService,
      Object.assign(
        tabs,
        createTabActions(
          tabs,
          () => undefined,
          () => undefined,
          () => undefined
        ),
        { openProject, selectProject }
      )
    ),
    provide(
      homeProjectActionsService,
      withHomeProjectActionStatus({
        canOpen,
        watchRemoteThumbnail: vi.fn(),
        canDuplicate: vi.fn(),
        canRename: vi.fn(),
        canDelete: vi.fn(),
        canDuplicateToLibrary: vi.fn(),
        canReviewDuplicateRealizations: vi.fn(),
        canSeparateProjectCopies: vi.fn(),
        open: vi.fn(),
        duplicate: vi.fn(),
        rename: vi.fn(),
        delete: vi.fn(),
        getDuplicateToLibraryTargets: vi.fn(() => []),
        duplicateToLibrary: vi.fn(),
        deleteDuplicateRealizations: vi.fn(),
        separateProjectCopies: vi.fn(),
      })
    ),
  ])
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

it('sorts by recency, searches visible metadata, and filters by library', async () => {
  render(<Projects />)
  const names = () =>
    within(screen.getByRole('list'))
      .getAllByRole('button')
      .map(({ textContent }) => textContent)
  expect(names()).toEqual(['Vent case', 'Angle bracket'])
  fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), {
    target: { value: 'name' },
  })
  expect(names()).toEqual(['Angle bracket', 'Vent case'])
  fireEvent.click(screen.getByRole('button', { name: 'Sort descending' }))
  expect(names()).toEqual(['Vent case', 'Angle bracket'])

  const search = screen.getByRole('searchbox', { name: 'Search projects' })
  fireEvent.change(search, { target: { value: '  2 FILES ' } })
  expect(names()).toEqual(['Angle bracket'])
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(names()).toEqual(['Vent case', 'Angle bracket'])

  fireEvent.click(screen.getByRole('button', { name: 'Filter libraries' }))
  fireEvent.click(
    await screen.findByRole('checkbox', { name: 'Personal Cloud' })
  )
  expect(names()).toEqual(['Angle bracket'])
})

it('opens cloud and local projects through the active workspace tab action', async () => {
  render(<Projects />)
  const cloudRow = screen.getByRole('button', { name: /Vent case/ })
  fireEvent.click(cloudRow)
  expect(cloudRow).toHaveAttribute('aria-expanded', 'true')
  const open = screen.getByRole('button', { name: 'Open in new tab' })
  await act(async () => {
    fireEvent.click(open)
  })
  expect(openProject).toHaveBeenNthCalledWith(1, entries[1])

  const localRow = screen.getByRole('button', { name: /Angle bracket/ })
  fireEvent.click(localRow, { detail: 1 })
  expect(cloudRow).toHaveAttribute('aria-expanded', 'false')
  expect(localRow).toHaveAttribute('aria-expanded', 'true')
  await act(async () => {
    fireEvent.click(localRow, { detail: 2 })
  })
  expect(openProject).toHaveBeenNthCalledWith(2, entries[0])
})

it('refreshes projects using the real provider contracts for both libraries', async () => {
  const refresh = Promise.withResolvers<undefined>()
  refreshCloud.mockReturnValue(refresh.promise)
  render(<Projects />)
  const button = screen.getByRole('button', { name: 'Refresh projects' })
  fireEvent.click(button)
  expect(refreshCloud).toHaveBeenCalledWith({ library: cloud })
  expect(invalidate).toHaveBeenCalledWith({ libraryId: local.id })
  expect(button).toHaveAttribute('aria-busy', 'true')
  expect(button).toBeDisabled()

  await act(async () => {
    refresh.resolve(undefined)
    await refresh.promise
  })
  expect(button).toHaveAttribute('aria-busy', 'false')
})

it('selects in a browsing workspace and keeps the separate open action independent', async () => {
  const tabs = registry.required(workspaceTabsService)
  const workspace: Workspace = {
    id: 'browse',
    label: 'Browse',
    defaultScope: 'global',
    scopes: ['global', 'project'],
    defaultVersion: 1,
    layout: area('cad', 'global'),
  }
  tabs.visitHome('/home?workspace=browse', 'home')
  const disconnect = tabs.connectSelection(() => ({
    workspace,
    arrangement: createArrangement(workspace),
    tabId: 'home',
    options: [workspace],
    select: vi.fn(),
  }))
  try {
    render(<Projects />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Vent case/ }))
    })
    expect(selectProject).toHaveBeenCalledWith(entries[1])
    expect(openProject).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open in new tab' }))
    })
    expect(openProject).toHaveBeenCalledWith(entries[1])
    expect(selectProject).toHaveBeenCalledOnce()
  } finally {
    disconnect()
  }
})
