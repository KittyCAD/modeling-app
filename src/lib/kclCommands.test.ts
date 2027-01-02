import { runCommand } from '@src/lib/commands/operation'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import {
  activeTextFileSignal,
  clearActiveTextFile,
  flushActiveTextFileWrite,
  scheduleActiveTextFileWrite,
} from '@src/lib/activeTextFile'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { kclCommands } from '@src/lib/kclCommands'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@src/lang/modelingWorkflows', () => ({
  updateModelingState: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/fileSystem/operationErrors', () => ({
  reportFileOperationError: vi.fn(),
}))

afterEach(() => {
  clearActiveTextFile()
  vi.clearAllMocks()
})

it('omits only the active file when two folders have a main.kcl', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const root = fsZds.join(fsZds.sep, 'project')
  const folder = fsZds.join(root, 'parts')
  const active = fsZds.join(root, 'main.kcl')
  const command = kclCommands({
    getProject: () => ({
      path: root,
      name: 'project',
      children: [
        { path: active },
        { path: folder, children: [{ path: fsZds.join(folder, 'main.kcl') }] },
      ],
    }),
    kclManager: { path: active, fileSettings: {} },
    wasmInstance: { relevant_file_extensions: () => ['kcl'] },
    isCurrentEditor: () => true,
  } as unknown as Parameters<typeof kclCommands>[0]).find(
    ({ name }) => name === 'Import'
  )
  const arg = command?.args?.path
  if (arg?.inputType !== 'options' || typeof arg.options !== 'function')
    throw new Error('Missing import options')
  expect(arg.options({ argumentsToSubmit: {} })).toEqual([
    { name: 'parts/main.kcl', value: 'parts/main.kcl' },
  ])
})

it.each([
  { outcome: 'imports a nested STEP after its latest save', saveFailed: false },
  { outcome: 'blocks the import when the latest save fails', saveFailed: true },
])('$outcome', async ({ saveFailed }) => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const projectPath = fsZds.join(fsZds.sep, 'project')
  const sourcePath = fsZds.join(projectPath, 'models', 'parts', 'cube.step')
  const firstSave = Promise.withResolvers<undefined>()
  const latestSave = Promise.withResolvers<undefined>()
  const writeFile = vi
    .fn()
    .mockReturnValueOnce(firstSave.promise)
    .mockReturnValueOnce(latestSave.promise)
  const fileOperations = {
    writeFile,
  } as unknown as FileOperationsRegistryService

  activeTextFileSignal.value = {
    path: sourcePath,
    name: 'cube.step',
    status: 'ready',
    text: 'original',
  }
  scheduleActiveTextFileWrite(fileOperations, sourcePath, 'first edit')
  const flushFirstSave = flushActiveTextFileWrite()
  scheduleActiveTextFileWrite(fileOperations, sourcePath, 'latest edit')

  const command = kclCommands({
    getProject: () => ({ path: projectPath }),
    isCurrentEditor: () => true,
    kclManager: {
      path: fsZds.join(projectPath, 'models', 'main.kcl'),
      fileSettings: {},
      ast: {
        type: 'Program',
        body: [],
        start: 0,
        end: 0,
        moduleId: 0,
        commentStart: 0,
      },
    },
  } as unknown as Parameters<typeof kclCommands>[0]).find(
    ({ name }) => name === 'Import'
  )
  if (!command) throw new Error('Missing Import command')

  const submission = runCommand(command, {
    path: 'models/parts/cube.step',
    localName: 'cube',
  })
  firstSave.resolve(undefined)
  await flushFirstSave
  await vi.waitFor(() =>
    expect(writeFile).toHaveBeenNthCalledWith(2, sourcePath, 'latest edit')
  )
  expect(updateModelingState).not.toHaveBeenCalled()

  if (saveFailed) {
    latestSave.reject(new Error('file write failed'))
    expect(await submission).toBeInstanceOf(Error)
    expect(updateModelingState).not.toHaveBeenCalled()
    return
  }

  latestSave.resolve(undefined)
  await submission

  expect(vi.mocked(updateModelingState).mock.calls[0]?.[0].body).toMatchObject([
    { type: 'ImportStatement', path: { filename: 'parts/cube.step' } },
  ])
})

it('validates KCL paths relative to the current file before importing', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const root = fsZds.join(fsZds.sep, 'project')
  const command = kclCommands({
    getProject: () => ({ path: root }),
    isCurrentEditor: () => true,
    kclManager: {
      path: fsZds.join(root, 'models', 'assembly.kcl'),
      ast: { body: [] },
      fileSettings: {},
    },
  } as unknown as Parameters<typeof kclCommands>[0]).find(
    ({ name }) => name === 'Import'
  )
  const arg = command?.args?.path
  if (arg?.inputType !== 'options' || !arg.validation)
    throw new Error('Missing import validation')
  const validate = arg.validation
  const check = (path: string) =>
    validate({ data: { path }, context: {} as CommandBarContext })

  await expect(check('models/pin.kcl')).resolves.toBe(true)
  await expect(check('models/parts/main.kcl')).resolves.toBe(true)
  await expect(check('models/parts/bolt.step')).resolves.toBe(true)
  await expect(check('models/parts/pin.kcl')).resolves.toMatch(/main\.kcl/)
  await expect(check('other/main.kcl')).resolves.toMatch(/current folder/)
})
