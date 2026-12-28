import { posix } from '@chainner/node-path'
import { Setting } from '@src/lib/settings/Setting'
import {
  isProjectLibrarySettings,
  type ProjectLibrarySetting,
} from '@src/lib/projectLibraries'
import { createActor } from 'xstate'
import { authMachine } from '@src/machines/authMachine'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import type { UserResponse } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import Projects from '@src/lib/designAreas/Design'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noopfs from '@src/lib/fs-zds/noopfs'
import projectLibraries from '@src/lib/projectLibraries/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { createProjectCommands } from '@src/lib/projectLibraries/commands'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'
import {
  projectCatalogEntriesFacet,
  settledProjectLibraryIdsFacet,
} from '@src/lib/projectLibraries/registry/catalog'
import { visibleHomeLibraries } from '@src/lib/homeProjects/visibility'
import {
  projectLibrariesService,
  projectLibraryTypesFacet,
  projectLibraryRealizationsService,
} from '@src/lib/projectLibraries/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { createFileOperationsExtension } from '@src/registry/extensions/fileOperations'

vi.mock('@src/lib/desktop', async (original) => ({
  ...(await original<object>()),
  getAppSettingsFilePath: async () => '/user/settings.toml',
}))
vi.mock('@src/env', async (original) => ({
  ...(await original<object>()),
  getEnvironmentNameFromEnv: () => 'zoo.dev',
}))
vi.mock('@src/lib/fs-zds', () => ({ default: posix }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
let registry: Registry
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    commands: { send: vi.fn() },
    fileOperations: { readFile: vi.fn() },
  }),
}))

async function setup() {
  const profile: UserResponse = {
    id: 'alex',
    email: 'alex@example.org',
    image: '',
    created_at: '',
    updated_at: '',
    allow_pay_as_you_go: false,
  }
  const user = signal(profile)
  const actor = createActor(authMachine, {
    input: { fileOperations: Promise.resolve(testFileOperations) },
  })
  const isLoggedIn = signal(true)
  const disk = createMemoryFileSystem({ ...noopfs.impl, ...posix })
  await disk.mkdir('/user', { recursive: true })
  const readdir = vi.spyOn(disk, 'readdir')
  async function add(name: string) {
    await disk.mkdir('/Parts/' + name + '/deep', { recursive: true })
    await disk.writeFile('/Parts/' + name + '/main.kcl', new Uint8Array())
  }
  async function start(nested = false) {
    registry = new Registry()
    const tabs = createWorkspaceTabs()
    const libraries = [{ type: 'directory', title: 'Shop', path: '/Parts' }]
    if (nested)
      libraries.push({ type: 'directory', title: 'CAD', path: '/Parts/CAD' })
    const settings = createTestSettings()
    settings.get().app.libraries = new Setting<ProjectLibrarySetting[]>({
      defaultValue: libraries,
      title: 'Libraries',
      description: 'Projects',
      validate: isProjectLibrarySettings,
    })
    const auth: AuthRegistryService = {
      actor,
      state: signal(actor.getSnapshot()),
      send: (event) => actor.send(event),
      user,
      isLoggedIn,
      token: signal(''),
      organization: {
        current: signal(undefined),
        loading: signal(false),
        error: signal(undefined),
        refresh: vi.fn(),
      },
      hasMultipleSignedInEnvironments: async () => false,
      sessionExpiredNotice: signal(undefined),
      clearSessionExpiredNotice: vi.fn(),
      useAuthState: () => actor.getSnapshot(),
      useToken: () => '',
      useUser: () => user.value,
    }
    await registry.configure([
      provide(authService, auth),
      provide(settingsService, settings),
      provide(
        workspaceTabsService,
        Object.assign(
          tabs,
          createTabActions(
            tabs,
            () => undefined,
            () => undefined,
            () => undefined
          )
        )
      ),
      createFileOperationsExtension(disk),
      projectLibraries,
    ])
    await waitFor(() =>
      expect(registry.get(settledProjectLibraryIdsFacet)).toHaveLength(
        libraries.length
      )
    )
    return render(<Projects />)
  }
  return { start, add, user, isLoggedIn, disk, readdir }
}

function projectPicker() {
  const command = createProjectCommands({
    projectOperations: registry.required(projectOperationsService),
    projectLibraries: registry.required(projectLibrariesService),
    getProjectCatalogEntries: () => registry.get(projectCatalogEntriesFacet),
    getCreateProjectLibraryTargets: () => [],
    projectSession: { openFile: vi.fn() },
    navigateToProject: vi.fn(),
    getDefaultProjectUnits: () => 'mm',
  }).find((command) => command.name === 'Import file from URL')
  const picker = command?.args?.projectName
  if (picker?.inputType !== 'options' || typeof picker.options !== 'function')
    throw new Error('Missing dynamic project picker')
  const options = picker.options
  return { options: () => options({ argumentsToSubmit: {} }) }
}

it('browses, searches and refreshes after restart without listing even the library root', async () => {
  const { start, add, disk, readdir } = await setup()
  await add('Bracket')
  await add('Plate')
  try {
    const first = await start()
    expect(readdir).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Find Projects' }))
    await screen.findByRole('button', { name: /Bracket/ })
    expect(readdir.mock.calls.map(([path]) => path)).toEqual(['/Parts'])
    first.unmount()
    await registry.dispose()

    await add('Unseen')
    readdir.mockClear()
    readdir.mockRejectedValue(
      new Error('No directory enumeration while browsing')
    )
    const second = await start()
    expect(await screen.findByRole('button', { name: /Plate/ })).toBeVisible()
    expect(screen.queryByText('Unseen')).toBeNull()
    fireEvent.change(
      screen.getByRole('searchbox', { name: 'Search projects' }),
      { target: { value: 'brack' } }
    )
    expect(screen.getByRole('button', { name: /Bracket/ })).toBeVisible()
    expect(screen.queryByText('Plate')).toBeNull()
    const readFile = disk.readFile.bind(disk)
    const read = vi.spyOn(disk, 'readFile')
    const stat = vi.spyOn(disk, 'stat')
    const picker = projectPicker()
    expect(
      picker
        .options()
        .map((p) => p.name)
        .sort()
    ).toEqual(['Bracket', 'Plate'])
    expect(read).not.toHaveBeenCalled()
    expect(stat).not.toHaveBeenCalled()
    await disk.writeFile(
      '/Parts/Bracket/project.toml',
      new TextEncoder().encode('title = "Bracket revision"')
    )
    const gate = Promise.withResolvers<undefined>()
    // Delay the personal index read so a launch arrives mid-refresh.
    read.mockImplementationOnce(async (path: string) => {
      await gate.promise
      return readFile(path)
    })
    registry.required(projectLibraryRealizationsService).invalidate()
    const ready = registry
      .required(projectLibrariesService)
      .whenLocalProjectsReady()
    const replacement = Promise.withResolvers<undefined>()
    const started = Promise.withResolvers<undefined>()
    read.mockImplementationOnce(async (path) => {
      started.resolve(undefined)
      await replacement.promise
      return readFile(path)
    })
    let finished = false
    void ready.then(() => {
      finished = true
    })
    registry.required(projectLibraryRealizationsService).invalidate()
    gate.resolve(undefined)
    await started.promise
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(finished).toBe(false)
    replacement.resolve(undefined)
    await ready
    expect(
      read.mock.calls.filter(([path]) => path.endsWith('projects-v1.json'))
    ).toHaveLength(2)
    expect(picker.options()).toContainEqual(
      expect.objectContaining({
        value: 'local:/Parts/Bracket',
        name: 'Bracket revision',
      })
    )
    await screen.findByText('Bracket revision')
    expect(readdir).not.toHaveBeenCalled()
    second.unmount()
  } finally {
    cleanup()
    await registry?.dispose()
  }
})

it('switches Home and command listings with the account and discards signed-out discoveries', async () => {
  const { start, add, user, isLoggedIn, readdir, disk } = await setup()
  const settled = () =>
    waitFor(() =>
      expect(registry.get(settledProjectLibraryIdsFacet)).toHaveLength(1)
    )
  const discover = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Find Projects' }))
  await add('Bracket')
  try {
    await start()
    discover()
    await screen.findByRole('button', { name: /Bracket/ })
    const picker = projectPicker()
    expect(picker.options()).toHaveLength(1)
    expect(
      disk.peekText(
        '/user/resources/known-projects/zoo.dev/alex/projects-v1.json'
      )
    ).toContain('/Parts/Bracket')
    readdir.mockClear()
    act(() => {
      user.value = { ...user.value, id: 'sam' }
    })
    expect(picker.options()).toEqual([])
    await settled()
    expect(screen.queryByText('Bracket')).toBeNull()
    expect(picker.options()).toEqual([])
    expect(readdir).not.toHaveBeenCalled()
    await add('Plate')
    discover()
    await screen.findByRole('button', { name: /Plate/ })
    act(() => {
      isLoggedIn.value = false
    })
    await settled()
    expect(screen.queryByText('Plate')).toBeNull()
    await add('Temporary')
    discover()
    await screen.findByRole('button', { name: /Temporary/ })
    readdir.mockClear()
    act(() => {
      user.value = { ...user.value, id: 'alex' }
      isLoggedIn.value = true
    })
    await screen.findByRole('button', { name: /Bracket/ })
    expect(screen.queryByText('Plate')).toBeNull()
    expect(screen.queryByText('Temporary')).toBeNull()
    act(() => {
      user.value = { ...user.value, id: 'sam' }
    })
    await screen.findByRole('button', { name: /Plate/ })
    expect(screen.queryByText('Temporary')).toBeNull()
    act(() => {
      isLoggedIn.value = false
    })
    await settled()
    expect(picker.options()).toEqual([])
    expect(readdir).not.toHaveBeenCalled()
  } finally {
    cleanup()
    await registry?.dispose()
  }
})

it('keeps an in-flight discovery with the account that requested it', async () => {
  const { start, add, user, readdir } = await setup()
  await add('Bracket')
  const pending = Promise.withResolvers<string[]>()
  try {
    await start()
    readdir.mockImplementationOnce(() => pending.promise)
    // Keep the operation alive independently of the Projects toolbar,
    // which cancels its pending scan when it unmounts.
    const { libraries } = visibleHomeLibraries(registry)
    const types = registry.get(projectLibraryTypesFacet)
    const library = libraries[0]
    const discover = types.get(library.type)?.operations?.discover
    if (!discover) throw new Error('Missing directory discovery')
    const discovery = discover.run({
      library,
      signal: new AbortController().signal,
    })
    await waitFor(() => expect(readdir).toHaveBeenCalledTimes(1))
    act(() => {
      user.value = { ...user.value, id: 'sam' }
    })
    pending.resolve(['Bracket'])
    await expect(discovery).resolves.toBe(1)
    expect(projectPicker().options()).toEqual([])
    expect(screen.queryByText('Bracket')).toBeNull()
    act(() => {
      user.value = { ...user.value, id: 'alex' }
    })
    await screen.findByRole('button', { name: /Bracket/ })
    expect(readdir).toHaveBeenCalledTimes(1)
  } finally {
    pending.resolve([])
    cleanup()
    await registry?.dispose()
  }
})

it('updates both library memberships when a nested project is discovered, renamed and deleted', async () => {
  const { start, add } = await setup()
  await add('CAD/Plate')
  try {
    await start(true)
    const { libraries } = visibleHomeLibraries(registry)
    const library = libraries.find((root) => root.path === '/Parts/CAD')
    if (!library) throw new Error('Missing nested library')
    const operations = registry
      .get(projectLibraryTypesFacet)
      .get(library.type)?.operations
    if (
      !operations?.discover ||
      !operations.renameProject ||
      !operations.deleteProject
    )
      throw new Error('Missing directory operations')
    const entries = () => registry.get(projectCatalogEntriesFacet)
    await operations.discover.run({
      library,
      signal: new AbortController().signal,
    })
    await waitFor(() => expect(entries()[0]?.libraryIds).toHaveLength(2))
    await operations.renameProject.run({
      library: libraries[0],
      project: entries()[0],
      requestedName: 'Panel',
    })
    await waitFor(() => expect(entries()[0]?.title).toBe('Panel'))
    await operations.deleteProject.run({ library, project: entries()[0] })
    await waitFor(() => expect(entries()).toHaveLength(0))
  } finally {
    cleanup()
    await registry?.dispose()
  }
})
it('persists a provider rename and forgets a deleted project across restart', async () => {
  const { start, add, disk, readdir } = await setup()
  await add('Bracket')
  try {
    const first = await start()
    fireEvent.click(screen.getByRole('button', { name: 'Find Projects' }))
    await screen.findByRole('button', { name: /Bracket/ })
    const libraries = registry.required(projectLibrariesService)
    const [entry] = registry.get(projectCatalogEntriesFacet)
    await act(async () => {
      await libraries.rename(entry, 'Fixture', { notify: false })
      await libraries.whenLocalProjectsReady()
    })
    expect(disk.peekText('/Parts/Bracket/project.toml')).toContain('Fixture')
    expect(projectPicker().options()).toMatchObject([{ name: 'Fixture' }])
    await screen.findByRole('button', { name: /Fixture/ })
    await act(async () => {
      await libraries.delete(registry.get(projectCatalogEntriesFacet)[0])
      await libraries.whenLocalProjectsReady()
    })
    await waitFor(() => expect(projectPicker().options()).toEqual([]))
    first.unmount()
    await registry.dispose()
    // Reusing the old path must not resurrect a forgotten entry.
    await add('Bracket')
    readdir.mockClear()
    await start()
    expect(registry.get(projectCatalogEntriesFacet)).toEqual([])
    expect(readdir).not.toHaveBeenCalled()
  } finally {
    cleanup()
    await registry?.dispose()
  }
})

it('cancels a copy when the account changes during source collection', async () => {
  const { start, add, user, readdir } = await setup()
  await add('Bracket')
  const gate = Promise.withResolvers<undefined>()
  try {
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Find Projects' }))
    await screen.findByRole('button', { name: /Bracket/ })
    const library = registry.required(projectLibrariesService)
    const [entry] = registry.get(projectCatalogEntriesFacet)
    const started = Promise.withResolvers<undefined>()
    readdir.mockImplementationOnce(async () => {
      started.resolve(undefined)
      await gate.promise
      return []
    })
    const copy = library.duplicateToLibrary(
      entry,
      entry.libraryIds?.[0] ??
        library.getDuplicateToLibraryTargets(entry)[0].library.id
    )
    await started.promise
    act(() => {
      user.value = { ...user.value, id: 'sam' }
    })
    gate.resolve(undefined)
    await expect(copy).rejects.toThrow('Account changed during duplication')
    expect(library.pendingActions.value.size).toBe(0)
  } finally {
    gate.resolve(undefined)
    cleanup()
    await registry?.dispose()
  }
})
