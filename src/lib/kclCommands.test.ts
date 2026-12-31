import { Effect } from 'effect'
import { runCommand, runOperation } from '@src/lib/commands/operation'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import * as queryAst from '@src/lang/queryAst'
import {
  activeTextFileSignal,
  clearActiveTextFile,
  flushActiveTextFileWrite,
  scheduleActiveTextFileWrite,
} from '@src/lib/activeTextFile'
import fsZds, { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { editParameterCommand, kclCommands } from '@src/lib/kclCommands'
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

it('rejects a prepared parameter edit when its document changes', async () => {
  const model = { path: 'main.kcl', code: 'blockHeight = 12mm', ast: {} }
  const command = editParameterCommand({
    kclManager: model,
    wasmInstance: {},
    isCurrentEditor: () => true,
  } as unknown as Parameters<typeof editParameterCommand>[0])
  const prepared = await Effect.runPromise(
    command.operation.prepare({ nodeToEdit: [], value: {} })
  )
  model.code = 'blockHeight = 14mm'

  expect(await runOperation(prepared)).toMatchObject({
    message: 'The model changed before the parameter edit.',
  })
  expect(updateModelingState).not.toHaveBeenCalled()
})

it('passes cancellation to a named parameter edit before it commits', async () => {
  const variable = { type: 'VariableDeclarator', init: {} }
  const lookup = vi
    .spyOn(queryAst, 'getNodeFromPath')
    .mockReturnValue({ node: variable } as never)
  const model = { path: 'main.kcl', code: 'blockHeight = 12mm', ast: {} }
  const command = editParameterCommand({
    kclManager: model,
    wasmInstance: {},
    isCurrentEditor: () => true,
  } as unknown as Parameters<typeof editParameterCommand>[0])
  const abort = new AbortController()

  try {
    expect(
      await runCommand(
        command,
        { nodeToEdit: [], value: { valueAst: {} } },
        { signal: abort.signal }
      )
    ).not.toBeInstanceOf(Error)
    expect(updateModelingState).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      model,
      { signal: abort.signal }
    )
  } finally {
    lookup.mockRestore()
  }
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
