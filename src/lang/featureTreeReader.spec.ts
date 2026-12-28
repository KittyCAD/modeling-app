import { executeAstMock } from '@src/lang/executeAstMock'
import { projectFsManager } from '@src/lang/std/fileSystemManager'
import { assertParse, countOperations, getAllOperations } from '@src/lang/wasm'
import { buildModelingMachineInput } from '@src/unitTestUtils'
import { assert, expect, it, onTestFinished, vi } from 'vitest'

it('returns only names and paths in legacy order across modules and reused memory', async () => {
  const { rustContext, wasmInstance } = await buildModelingMachineInput()
  const path = '/numeric-variables/main.kcl'
  const importedPath = '/numeric-variables/part.kcl'
  const importedCode = 'export width = 3\n'
  const fileSystem: { readFile(path: string): Promise<Buffer> } =
    projectFsManager
  const read = vi
    .spyOn(fileSystem, 'readFile')
    .mockImplementation(async (path) => {
      expect(path).toBe(importedPath)
      return Buffer.from(importedCode)
    })
  onTestFinished(() => {
    read.mockRestore()
  })
  const source = `@settings(kclVersion = 3.0)
import width as importedWidth from "part.kcl"
width = 10mm
label = "part"
height = width * 2
`
  await rustContext.sendOpenProject(path, [
    { id: 0, path, text: source },
    { id: 1, path: importedPath, text: importedCode },
  ])
  const run = async (code: string, usePrevMemory: boolean) => {
    const { execState, errors } = await executeAstMock({
      ast: assertParse(code, wasmInstance),
      rustContext,
      path,
      usePrevMemory,
    })
    expect(errors).toEqual([])
    const expected = getAllOperations(execState.operations).flatMap((op) =>
      op.type === 'VariableDeclaration' && op.value.type === 'Number'
        ? [{ name: op.name, nodePath: op.nodePath }]
        : []
    )
    const reader = execState.operations.featureTree
    assert(reader)
    expect(reader.getNumericVariables()).toStrictEqual(expected)
    return reader
  }

  const first = await run(source, false)
  const original = first.getNumericVariables()
  const projectNames = (variables: typeof original) =>
    variables
      .map(({ name }) => name)
      .filter((name) => ['width', 'height', 'depth', 'label'].includes(name))
  expect(projectNames(original)).toEqual(['width', 'height', 'width'])
  const replay = await run(source, true)
  expect(replay.getNumericVariables()).toStrictEqual(original)
  const rerun = await run(source.replace('label = "part"', 'depth = 7'), true)
  expect(projectNames(rerun.getNumericVariables())).toEqual([
    'width',
    'depth',
    'height',
    'width',
  ])
  expect(first.getNumericVariables()).toStrictEqual(original)
})

it('keeps the previous reader while executing without operation callbacks', async () => {
  const { kclManager, rustContext, wasmInstance } =
    await buildModelingMachineInput()
  const parse = (name: string) =>
    assertParse(`@settings(kclVersion = 3.0)\n${name} = 1`, wasmInstance)
  const first = parse('previous')
  const next = parse('current')
  const previous = await rustContext.executeMock(first, {}, undefined, false)
  const current = await rustContext.executeMock(next, {}, undefined, false)
  kclManager.engineCommandManager.started = true
  const pending = Promise.withResolvers<typeof current>()
  const execute = vi
    .spyOn(rustContext, 'execute')
    .mockResolvedValueOnce(previous)
    .mockReturnValueOnce(pending.promise)
  await kclManager.executeAst({ ast: first })
  const run = kclManager.executeAst({ ast: next })
  try {
    expect(execute).toHaveBeenCalledTimes(2)
    expect(execute.mock.calls[1][3]).toBeUndefined()
    expect(kclManager.isExecuting).toBe(true)
    expect(kclManager.operationsByModule).toBe(previous.operations)
  } finally {
    pending.resolve(current)
    await run
    execute.mockRestore()
  }
  expect(kclManager.operationsByModule).toBe(current.operations)
  expect(kclManager.lastSuccessfulOperations).toBe(current.operations)
  expect(previous.operations.featureTree?.getRoots()[0].metadata).toMatchObject(
    { name: 'previous' }
  )
})

it('keeps WASM queries scoped to their original operations snapshot', async () => {
  const { rustContext, wasmInstance } = await buildModelingMachineInput()
  const run = (source: string) =>
    executeAstMock({
      ast: assertParse(`@settings(kclVersion = 3.0)\n${source}`, wasmInstance),
      rustContext,
      usePrevMemory: false,
    })
  const first = await run('a = 1\nb = 2\nc = 3\nd = 4\ne = 5')
  expect(first.errors).toEqual([])
  const saved = first.execState.operations
  const reader = saved.featureTree
  assert(reader)
  expect(structuredClone(saved)).toStrictEqual({ map: saved.map })
  expect(JSON.parse(JSON.stringify(saved))).toEqual({ map: saved.map })
  const roots = reader.getRoots()
  expect(roots).toEqual([
    {
      node: { type: 'VariableGroup', id: expect.any(Number), childCount: 5 },
      metadata: null,
    },
  ])
  const group = roots[0].node.id
  expect(reader.getOperation(group)).toBeNull()
  const children = reader.getChildren(group)
  expect(children.map((row) => row.metadata?.type)).toEqual(
    Array(5).fill('VariableDeclaration')
  )
  expect(children.map(({ node }) => reader.getOperation(node.id))).toEqual(
    saved.map[0]
  )
  const leaf = children[0].node.id
  expect(reader.getChildren(leaf)).toEqual([])
  for (const id of [-1, 0.5, NaN, Infinity, 1000, 2 ** 32, 2 ** 32 + group]) {
    expect(reader.getChildren(id)).toEqual([])
    expect(reader.getOperation(id)).toBeNull()
  }

  const failed = await run('other = 42\nbad = missingName')
  expect(failed.errors).toHaveLength(1)
  const partial = failed.execState.operations
  expect(partial).toBe(failed.errors[0].operations)
  expect(partial.featureTree?.getOperation(leaf)).toMatchObject({
    name: 'other',
  })
  // The raw count also includes operations outside the root module.
  const previousCount = countOperations(saved)
  const partialCount = countOperations(partial)
  expect(previousCount).toBeGreaterThan(partialCount)
  saved.map = {}
  partial.map = {}
  expect(partial.featureTree?.getOperationCount()).toBe(partialCount)
  expect(partial.featureTree?.getNumericVariables()[0]).toMatchObject({
    name: 'other',
  })
  expect(reader.getOperationCount()).toBe(previousCount)
  expect(reader.getOperation(leaf)).toMatchObject({ name: 'a' })
})
