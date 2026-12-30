import { createEmptyAst } from '@src/editor/plugins/ast'
import { createModelingTestHarness } from '@src/lang/testHelpers/modelingTestHarness'
import { emptyExecState } from '@src/lang/wasm'
import type * as ClientErrors from '@src/lib/clientErrors'
import { runTestAst, getAstAndArtifactGraph } from '@src/lib/testHelpers'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@src/lib/clientErrors', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientErrors>()),
  reportClientError: vi.fn().mockResolvedValue(undefined),
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllTimers()
  vi.useRealTimers()
  localStorage.clear()
})

it('serializes artifact helpers behind active work on the same manager', async () => {
  const { kclManager } = createModelingTestHarness('x = 1')
  const instance = await kclManager.wasmInstancePromise
  const active = Promise.withResolvers<ReturnType<typeof emptyExecState>>()
  const first = Promise.withResolvers<ReturnType<typeof emptyExecState>>()
  const second = Promise.withResolvers<ReturnType<typeof emptyExecState>>()
  const firstState = emptyExecState()
  const secondState = emptyExecState()
  kclManager.engineCommandManager.started = true
  const rustExecute = vi
    .spyOn(kclManager.rustContext, 'execute')
    .mockReturnValueOnce(active.promise)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  vi.useFakeTimers()
  const priorRender = runTestAst(kclManager, createEmptyAst())
  await vi.waitFor(() => expect(rustExecute).toHaveBeenCalledTimes(1))
  const firstRead = getAstAndArtifactGraph('x = 2', instance, kclManager)
  const secondRead = getAstAndArtifactGraph('x = 3', instance, kclManager)
  active.resolve(emptyExecState())
  await priorRender
  await vi.waitFor(() => expect(rustExecute).toHaveBeenCalledTimes(2))
  await vi.advanceTimersByTimeAsync(0)
  expect(rustExecute).toHaveBeenCalledTimes(2)
  first.resolve(firstState)
  await vi.advanceTimersByTimeAsync(100)
  await vi.waitFor(() => expect(rustExecute).toHaveBeenCalledTimes(3))
  second.resolve(secondState)
  await vi.advanceTimersByTimeAsync(100)
  const [firstResult, secondResult] = await Promise.all([firstRead, secondRead])
  expect(firstResult.artifactGraph).toBe(firstState.artifactGraph)
  expect(firstResult.operations).toBe(firstState.operations)
  expect(secondResult.artifactGraph).toBe(secondState.artifactGraph)
  expect(secondResult.operations).toBe(secondState.operations)
})

it('releases the next artifact helper after execution fails', async () => {
  const { kclManager } = createModelingTestHarness('x = 1')
  const instance = await kclManager.wasmInstancePromise
  const executionError = new Error('execution failed')
  kclManager.engineCommandManager.started = true
  const executeAst = vi
    .spyOn(kclManager.rustContext, 'execute')
    .mockRejectedValueOnce(executionError)
    .mockResolvedValueOnce(emptyExecState())
  const failedRead = getAstAndArtifactGraph('x = 1', instance, kclManager)
  const nextRead = getAstAndArtifactGraph('x = 2', instance, kclManager)
  await expect(failedRead).rejects.toBe(executionError)
  await expect(nextRead).resolves.toBeDefined()
  expect(executeAst).toHaveBeenCalledTimes(2)
  expect(kclManager.isExecuting).toBe(false)
})
