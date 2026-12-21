import { createCommandBar } from '@src/lib/commands/commandBar'
import { MachineManager } from '@src/lib/MachineManager'
import { signal } from '@preact/signals-core'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import type { Project } from '@src/lib/project'
import * as trap from '@src/lib/trap'
import { getModule, type ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandSystemService } from '@src/registry/contracts/commands'
import { fileOperationsMountsFacet } from '@src/registry/contracts/fileOperations'
import {
  projectExplorerProjectMenuItemsFacet,
  projectExplorerRowContextMenuItemsFacet,
} from '@src/registry/contracts/projectExplorer'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import projectExplorerExtension from '@src/registry/extensions/projectExplorer'
import {
  contribute,
  factory as defineFactory,
  provide,
  Registry,
  type Factory,
} from 'plankton'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const mockWasm = vi.hoisted(() => ({
  import_file_extensions: vi.fn(() => ['step', 'sldprt', 'prt']),
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({ getModule: () => mockWasm }))

beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
})

describe('project explorer extension', () => {
  let registry: Registry
  const send = vi.fn()

  beforeEach(() => {
    registry = new Registry()
    vi.clearAllMocks()
  })
  afterEach(async () => {
    await registry.dispose()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const context = (
    name = 'cube.step',
    projectPath = fsZds.join(fsZds.sep, 'projects', 'assembly')
  ) => {
    const mainPath = fsZds.join(projectPath, 'main.kcl')
    const project: Project = {
      name: 'assembly',
      path: projectPath,
      default_file: mainPath,
      children: [],
      metadata: null,
      kcl_file_count: 1,
      directory_count: 0,
      readWriteAccess: true,
    }
    return {
      project,
      file: { name: 'main.kcl', path: mainPath, children: null },
      readOnly: false,
      row: {
        name,
        path: fsZds.join(projectPath, name),
        isFolder: false,
        isFake: false,
      },
    }
  }
  const configure = async (
    promise: Promise<ModuleType> = Promise.resolve(getModule())
  ) => {
    const wasmPromise = signal(promise)
    await registry.configure([
      projectExplorerExtension,
      defineFactory({
        create: () => ({
          items: [
            provideWasmPromise(() => wasmPromise.value),
            provide(commandSystemService, {
              ...createCommandBar({
                commands: [],
                machineManager: new MachineManager(),
                wasmInstancePromise: new Promise(() => {}),
              }),
              send,
            }),
          ],
        }),
      }) satisfies Factory,
    ])
    return wasmPromise
  }

  const importItem = () => {
    const item = registry
      .get(projectExplorerRowContextMenuItemsFacet)
      .find((item) => item.id === 'import-in-current-file')
    if (!item) throw new Error('Missing import menu contribution')
    return item
  }

  const waitForImport = async () => {
    await vi.waitFor(() =>
      expect(importItem().isVisible?.(context())).toBe(true)
    )
  }
  it('contributes the import and reveal menu items in order', async () => {
    await registry.configure([projectExplorerExtension])
    expect(
      registry.get(projectExplorerProjectMenuItemsFacet).map((item) => item.id)
    ).toEqual(['reveal-in-file-explorer.project-menu'])
    expect(
      registry
        .get(projectExplorerRowContextMenuItemsFacet)
        .map((item) => item.id)
    ).toEqual([
      'import-in-current-file',
      'reveal-in-file-explorer.row-context-menu',
    ])
  })

  it('hides both reveal actions for cloud projects on desktop', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Electron')
    vi.stubGlobal('electron', { showInFolder: vi.fn() })
    const root = fsZds.join(fsZds.sep, '__zoo_cloud__')
    await registry.configure([
      projectExplorerExtension,
      contribute(fileOperationsMountsFacet, () => ({
        root,
        operations: testFileOperations,
      })),
    ])
    const [projectReveal] = registry.get(projectExplorerProjectMenuItemsFacet)
    const rowReveal = registry
      .get(projectExplorerRowContextMenuItemsFacet)
      .find((item) => item.id === 'reveal-in-file-explorer.row-context-menu')
    const cloud = context('cube.step', fsZds.join(root, 'assembly'))

    expect(
      projectReveal?.isVisible?.({
        project: cloud.project,
        projectPath: cloud.project.path,
      })
    ).toBe(false)
    expect(rowReveal?.isVisible?.(cloud)).toBe(false)
    expect(rowReveal?.isVisible?.(context())).toBe(true)
  })

  it.each([
    { name: 'cube.step', canImport: true },
    { name: 'cube.STEP', canImport: true },
    { name: 'cube.prt.1', canImport: true },
    { name: 'part.kcl', canImport: true },
    { name: 'main.kcl', canImport: false },
    { name: 'notes.txt', canImport: false },
    { name: 'notes.md', canImport: false },
    { name: 'folder.prt', isFolder: true, canImport: false },
    { name: 'placeholder.kcl', isFake: true, canImport: false },
  ])(
    'shows the import action for $name: $canImport',
    async ({ name, canImport, isFolder = false, isFake = false }) => {
      await configure()
      await waitForImport()
      const menuContext = context(name)
      menuContext.row.isFolder = isFolder
      menuContext.row.isFake = isFake
      expect(importItem().isVisible?.(menuContext)).toBe(canImport)
    }
  )

  it.each([{ readOnly: true }, { file: undefined }, { project: undefined }])(
    'does not import without an editable current file: %j',
    async (override) => {
      await configure()
      await waitForImport()
      const menuContext = { ...context(), ...override }
      expect(importItem().isVisible?.(menuContext)).toBe(false)
      importItem().onSelect(menuContext)
      expect(send).not.toHaveBeenCalled()
    }
  )

  it('opens the registered Import command with the nested project-relative path', async () => {
    await configure()
    await waitForImport()
    importItem().onSelect(context(fsZds.join('parts', 'cube.step')))
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'Find and select command',
      data: {
        name: 'Import',
        groupId: 'code',
        argDefaultValues: { path: 'parts/cube.step' },
      },
    })
  })

  it('updates the menu when the registry Wasm promise resolves', async () => {
    const pending = Promise.withResolvers<ModuleType>()
    await configure(pending.promise)
    expect(importItem().isVisible?.(context())).toBe(false)
    pending.resolve(getModule())
    await waitForImport()
  })

  it('ignores a replaced Wasm promise that resolves late', async () => {
    const pending = Promise.withResolvers<ModuleType>()
    const wasmPromise = await configure(pending.promise)
    expect(importItem().isVisible?.(context())).toBe(false)
    await Promise.resolve()
    wasmPromise.value = Promise.resolve({
      ...getModule(),
      import_file_extensions: () => ['obj'],
    })
    await vi.waitFor(() =>
      expect(importItem().isVisible?.(context('cube.obj'))).toBe(true)
    )
    pending.resolve(getModule())
    await pending.promise
    expect(importItem().isVisible?.(context())).toBe(false)
    expect(mockWasm.import_file_extensions).not.toHaveBeenCalled()
  })

  it('does not update after the extension is disposed', async () => {
    const pending = Promise.withResolvers<ModuleType>()
    await configure(pending.promise)
    importItem()
    await Promise.resolve()
    await registry.dispose()
    pending.resolve(getModule())
    await pending.promise
    expect(mockWasm.import_file_extensions).not.toHaveBeenCalled()
  })

  it('reports Wasm initialization failures and keeps imports hidden', async () => {
    const report = vi
      .spyOn(trap, 'reportRejection')
      .mockImplementation(() => {})
    const pending = Promise.withResolvers<ModuleType>()
    await configure(pending.promise)
    expect(importItem().isVisible?.(context())).toBe(false)
    await Promise.resolve()
    const error = new Error('Wasm failed to initialize')
    pending.reject(error)
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(error))
    expect(importItem().isVisible?.(context())).toBe(false)
  })
})
