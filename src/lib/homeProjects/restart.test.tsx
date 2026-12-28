import { posix } from '@chainner/node-path'
import { signal } from '@preact/signals-core'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { provide, Registry } from 'plankton'
import { expect, it, vi } from 'vitest'
import Projects from '@src/lib/designAreas/Design'
import { createMemoryFileSystem } from '@src/lib/fs-zds/memory'
import noopfs from '@src/lib/fs-zds/noopfs'
import projectLibraries from '@src/lib/projectLibraries/registry'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'
import { homeProjectSettledLibraryIdsFacet } from '@src/registry/contracts/homeProjects'
import { projectLibraryRealizationsService } from '@src/registry/contracts/projectLibraries'
import {
  settingsService,
  type SettingsRegistryService,
} from '@src/registry/contracts/settings'
import { createFileOperationsExtension } from '@src/registry/extensions/fileOperations'
import homeProjects from '@src/registry/extensions/homeProjects'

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

it('browses, searches and refreshes after restart without listing even the library root', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IDBKeyRange', IDBKeyRange)
  const disk = createMemoryFileSystem({ ...noopfs.impl, ...posix })
  const readdir = vi.spyOn(disk, 'readdir')
  async function add(name: string) {
    await disk.mkdir('/Parts/' + name + '/deep', { recursive: true })
    await disk.writeFile('/Parts/' + name + '/main.kcl', new Uint8Array())
  }
  async function start() {
    registry = new Registry()
    const tabs = createWorkspaceTabs()
    const libraries = [{ type: 'directory', title: 'Shop', path: '/Parts' }]
    await registry.configure([
      provide(settingsService, {
        current: signal({
          app: {
            libraries: { current: libraries, currentSignal: signal(libraries) },
          },
        }),
      } as unknown as SettingsRegistryService),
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
      homeProjects,
    ])
    await waitFor(() =>
      expect(registry.get(homeProjectSettledLibraryIdsFacet)).toHaveLength(1)
    )
    return render(<Projects />)
  }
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
    const commands = await registry
      .required(projectOperationsService)
      .listProjects('/Parts')
    expect(commands.map((p) => p.name).sort()).toEqual(['Bracket', 'Plate'])
    await disk.writeFile(
      '/Parts/Bracket/project.toml',
      new TextEncoder().encode('title = "Bracket revision"')
    )
    registry.required(projectLibraryRealizationsService).invalidate()
    await screen.findByText('Bracket revision')
    expect(readdir).not.toHaveBeenCalled()
    second.unmount()
  } finally {
    cleanup()
    await registry?.dispose()
    vi.unstubAllGlobals()
  }
})
