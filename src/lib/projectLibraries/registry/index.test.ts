import { posix } from '@chainner/node-path'
import { createFileOperationsScheduler } from '@src/lib/fileSystem/scheduler'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noopfs from '@src/lib/fs-zds/noopfs'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { signal } from '@preact/signals-core'
import {
  type ProjectLibrarySetting,
  projectLibrariesFromSettings,
} from '@src/lib/projectLibraries'
import projectLibrariesExtension from '@src/lib/projectLibraries/registry'
import {
  homeProjectLoadingLibraryIdsFacet,
  homeProjectSettledLibraryIdsFacet,
} from '@src/registry/contracts/homeProjects'
import {
  type ProjectLibraryRealizationContribution,
  type ProjectLibraryTypeContribution,
  projectLibraryRealizationsFacet,
  projectLibraryRealizationsService,
  projectLibraryTypesFacet,
} from '@src/registry/contracts/projectLibraries'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import { settingsService } from '@src/registry/contracts/settings'
import { waitFor } from '@testing-library/react'
import { contribute, type InputOf, provide, Registry } from 'plankton'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('@src/lib/fs-zds', () => ({ default: posix }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
function createSettingsService(libraries: readonly ProjectLibrarySetting[]) {
  const current = signal({
    app: {
      libraries: {
        current: libraries,
      },
    },
  })
  return {
    actor: {
      getSnapshot: () => ({
        matches: (state: string) => state === 'idle',
      }),
    },
    current,
    get: () => current.value,
    send: vi.fn(),
    useSettings: () => current.value,
  } as unknown as SettingsRegistryService
}
describe('project library realizations registry service', () => {
  let registry: Registry | undefined
  afterEach(async () => {
    await registry?.dispose()
    registry = undefined
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  it('lists and refreshes a configured library without WASM or project directory reads', async () => {
    const memory = createMemoryFileSystem({ ...noopfs.impl, ...posix })
    await memory.mkdir('/projects/bracket/parts', { recursive: true })
    await memory.writeFile('/projects/bracket/main.kcl', new Uint8Array())
    await memory.writeFile('/projects/bracket/parts/bolt.kcl', new Uint8Array())
    const scheduler = createFileOperationsScheduler(memory)
    const readDirectory = vi.fn(scheduler.operations.readDirectory)
    const directory = { title: 'Local', path: '/projects', type: 'directory' }
    const app = new Registry()
    try {
      await app.configure([
        provide(fileOperationsService, {
          ...scheduler.operations,
          readDirectory,
        }),
        provide(settingsService, createSettingsService([directory])),
        projectLibrariesExtension,
      ])
      const rows = () => app.get(projectLibraryRealizationsFacet)
      await vi.waitFor(() =>
        expect(rows().map((row) => row.localProjectPath)).toEqual([
          '/projects/bracket',
        ])
      )
      await memory.writeFile(
        '/projects/bracket/project.toml',
        new TextEncoder().encode('title = "New title"')
      )
      app.required(projectLibraryRealizationsService).invalidate()
      await vi.waitFor(() => expect(rows()[0]?.title).toBe('New title'))
      expect(new Set(readDirectory.mock.calls.map(([path]) => path))).toEqual(
        new Set(['/projects'])
      )
    } finally {
      await app.dispose()
      await scheduler.dispose()
    }
  })
  it('keeps directory scans cached when the cloud catalog changes', async () => {
    const readRealizations = vi.fn(async () => [])
    const readCloudRealizations = async () => []
    const cloudLibraries = signal<ProjectLibraryTypeContribution['libraries']>(
      []
    )
    registry = new Registry()
    await registry.configure([
      provide(
        settingsService,
        createSettingsService([
          {
            title: 'Local projects',
            path: '/projects',
            type: 'custom-directory',
          },
        ])
      ),
      contribute(projectLibraryTypesFacet, () => ({
        type: 'custom-directory',
        title: 'Directory',
        readRealizations,
      })),
      contribute(projectLibraryTypesFacet, () => ({
        type: 'cloud',
        title: 'Cloud',
        libraries: cloudLibraries.value,
        readRealizations: readCloudRealizations,
      })),
      projectLibrariesExtension,
    ])
    await vi.waitFor(() => expect(readRealizations).toHaveBeenCalledOnce())

    cloudLibraries.value = [
      {
        id: 'cloud-new',
        title: 'New cloud library',
        path: '/cloud',
        type: 'cloud',
      },
    ]
    await vi.waitFor(() =>
      expect(
        registry?.get(projectLibraryTypesFacet).get('cloud')?.libraries
      ).toHaveLength(1)
    )
    expect(readRealizations).toHaveBeenCalledOnce()
  })
  it('publishes ready projects and discards progress from a superseded scan', async () => {
    const settings = createSettingsService([
      { title: 'Local projects', path: '/projects', type: 'custom-directory' },
    ])
    const first =
      Promise.withResolvers<ProjectLibraryRealizationContribution[]>()
    const refresh =
      Promise.withResolvers<ProjectLibraryRealizationContribution[]>()
    const readRealizations = vi
      .fn<NonNullable<ProjectLibraryTypeContribution['readRealizations']>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(refresh.promise)
    const current = new Registry()
    registry = current
    await current.configure([
      provide(settingsService, settings),
      contribute(projectLibraryTypesFacet, () => ({
        type: 'custom-directory',
        title: 'Directory',
        readRealizations,
      })),
      projectLibrariesExtension,
    ])
    await vi.waitFor(() => expect(readRealizations).toHaveBeenCalledOnce())
    const [{ library, onProgress }] = readRealizations.mock.calls[0]
    const project = {
      library,
      localProjectPath: '/projects/ready',
      localProjectName: 'ready',
      name: 'Ready project',
      readWriteAccess: true,
    }
    const paths = () =>
      current
        .get(projectLibraryRealizationsFacet)
        .map(({ localProjectPath }) => localProjectPath)

    try {
      onProgress?.([project])
      expect(paths()).toEqual(['/projects/ready'])
      expect(current.get(homeProjectSettledLibraryIdsFacet)).toEqual([])

      current.required(projectLibraryRealizationsService).invalidate()
      await vi.waitFor(() => expect(readRealizations).toHaveBeenCalledTimes(2))
      onProgress?.([{ ...project, localProjectPath: '/projects/stale' }])
      expect(paths()).toEqual(['/projects/ready'])
      refresh.resolve([project])
      await vi.waitFor(() =>
        expect(current.get(homeProjectSettledLibraryIdsFacet)).toEqual([
          library.id,
        ])
      )
    } finally {
      first.resolve([])
      refresh.resolve([])
    }
  })
  it.each(['success', 'failure'] as const)(
    'reports directory discovery pending for seven seconds through %s',
    async (outcome) => {
      vi.useFakeTimers()
      const libraries = [
        {
          title: 'Slow disk',
          path: '/slow',
          type: 'custom-directory',
        },
      ]
      const listing = Promise.withResolvers<[]>()
      const readRealizations = vi.fn(() => listing.promise)
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      registry = new Registry()
      const _projectLibraryTypesContribution: InputOf<
        typeof projectLibraryTypesFacet
      > = {
        type: 'custom-directory',
        title: 'Custom Directory',
        readRealizations,
      }
      const configured = registry.configure([
        [provide(settingsService, createSettingsService(libraries))],
        [
          contribute(
            projectLibraryTypesFacet,
            () => _projectLibraryTypesContribution
          ),
        ],
        projectLibrariesExtension,
      ])
      try {
        expect(registry.observe(projectLibraryRealizationsFacet).value).toEqual(
          []
        )
        const loading = registry.observe(homeProjectLoadingLibraryIdsFacet)
        const settled = registry.observe(homeProjectSettledLibraryIdsFacet)
        // No request is running yet; this must still be an unknown, not empty, library.
        expect(readRealizations).not.toHaveBeenCalled()
        expect(loading.value).toEqual([])
        expect(settled.value).toEqual([])
        await configured
        await vi.waitFor(() => expect(readRealizations).toHaveBeenCalledOnce())
        expect(loading.value).toEqual([
          projectLibrariesFromSettings(libraries)[0].id,
        ])
        await vi.advanceTimersByTimeAsync(7_000)
        expect(loading.value).toHaveLength(1)
        expect(settled.value).toEqual([])
        if (outcome === 'failure') listing.reject(new Error('Read failed'))
        else listing.resolve([])
        await listing.promise.catch(() => undefined)
        await vi.advanceTimersByTimeAsync(0)
        expect(loading.value).toEqual([])
        expect(settled.value).toEqual([
          projectLibrariesFromSettings(libraries)[0].id,
        ])
        const refresh = Promise.withResolvers<[]>()
        readRealizations.mockReturnValue(refresh.promise)
        registry.required(projectLibraryRealizationsService).invalidate()
        await vi.waitFor(() => expect(loading.value).toHaveLength(1))
        expect(settled.value).toEqual([
          projectLibrariesFromSettings(libraries)[0].id,
        ])
        refresh.resolve([])
        await vi.waitFor(() => expect(loading.value).toEqual([]))
      } finally {
        listing.resolve([])
        log.mockRestore()
      }
    }
  )
  it('refreshes watched libraries and invalidates only the library that changes', async () => {
    const librarySettings = [
      {
        title: 'Library A',
        path: '/projects-a',
        type: 'custom-directory',
      },
      {
        title: 'Library B',
        path: '/projects-b',
        type: 'custom-directory',
      },
    ] satisfies ProjectLibrarySetting[]
    const readRealizations = vi.fn(async () => [])
    const registrations: {
      path: string
      key: string
      callback: (eventType: string, path: string) => void
      options?: {
        depth?: number
      }
    }[] = []
    const originalElectron = window.electron
    const electronMock = {
      ...(originalElectron ?? {}),
      watchFileOn: vi.fn((path, key, callback, options) => {
        registrations.push({
          path,
          key,
          callback,
          options,
        })
      }),
      watchFileOff: vi.fn(),
    } as NonNullable<typeof window.electron>
    Object.defineProperty(window, 'electron', {
      configurable: true,
      value: electronMock,
    })
    let dispose: (() => void) | undefined
    try {
      registry = new Registry()
      const _projectLibraryTypesContribution2: InputOf<
        typeof projectLibraryTypesFacet
      > = {
        type: 'custom-directory',
        title: 'Custom Directory',
        readRealizations,
      } satisfies InputOf<typeof projectLibraryTypesFacet>
      await registry.configure([
        [provide(settingsService, createSettingsService(librarySettings))],
        [
          contribute(
            projectLibraryTypesFacet,
            (): ProjectLibraryTypeContribution =>
              _projectLibraryTypesContribution2
          ),
        ],
        projectLibrariesExtension,
      ])
      expect(registry.observe(projectLibraryRealizationsFacet).value).toEqual(
        []
      )
      await waitFor(() => expect(readRealizations).toHaveBeenCalledTimes(2))
      readRealizations.mockClear()
      dispose = registry
        .required(projectLibraryRealizationsService)
        .watchConfiguredLibraries({
          libraries: projectLibrariesFromSettings(librarySettings),
        })
      expect(electronMock.watchFileOn).toHaveBeenCalledWith(
        '/projects-a',
        expect.any(String),
        expect.any(Function),
        {
          depth: 0,
        }
      )
      expect(electronMock.watchFileOn).toHaveBeenCalledWith(
        '/projects-b',
        expect.any(String),
        expect.any(Function),
        {
          depth: 0,
        }
      )
      await waitFor(() => expect(readRealizations).toHaveBeenCalledTimes(2))
      readRealizations.mockClear()
      vi.useFakeTimers()
      const libraryAWatcher = registrations.find(
        (registration) => registration.path === '/projects-a'
      )
      libraryAWatcher?.callback('unlinkDir', '/projects-a/old-project/main.kcl')
      libraryAWatcher?.callback('unlinkDir', '/projects-b/old-project')
      libraryAWatcher?.callback('ready', '/projects-a/old-project')
      await vi.advanceTimersByTimeAsync(750)
      expect(readRealizations).not.toHaveBeenCalled()
      libraryAWatcher?.callback('unlinkDir', '/projects-a/old-project')
      await vi.advanceTimersByTimeAsync(750)
      await Promise.resolve()
      await Promise.resolve()
      expect(readRealizations).toHaveBeenCalledTimes(1)
      expect(readRealizations).toHaveBeenCalledWith(
        expect.objectContaining({
          library: expect.objectContaining({
            path: '/projects-a',
          }),
        })
      )
      expect(readRealizations).not.toHaveBeenCalledWith(
        expect.objectContaining({
          library: expect.objectContaining({
            path: '/projects-b',
          }),
        })
      )
      dispose()
      dispose = undefined
      expect(electronMock.watchFileOff).toHaveBeenCalledTimes(2)
    } finally {
      dispose?.()
      Object.defineProperty(window, 'electron', {
        configurable: true,
        value: originalElectron,
      })
    }
  })
})
