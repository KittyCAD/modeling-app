import { Effect } from 'effect'
import { createActor, createMachine } from 'xstate'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { KclManager } from '@src/lang/KclManager'
import {
  deferOperation,
  runCommand,
  runOperation,
} from '@src/lib/commands/operation'
import { withModelingCommandCompletion } from '@src/lib/kcl/modeling/commandCompletion'

const actors: ReturnType<typeof createActor>[] = []
afterEach(() => {
  for (const actor of actors.splice(0)) actor.stop()
})

function fixture(
  options: {
    changeCode?: boolean
    executeCode?: boolean
    executionError?: Error
    commandError?: Error
    externalEditOnError?: boolean
  } = {}
) {
  const model = {
    path: 'main.kcl',
    code: 'before',
    lastSuccessfulCode: 'before',
  }
  const actor = createActor(
    createMachine({
      initial: 'idle',
      states: { idle: { on: { Appearance: 'idle' } } },
    })
  )
  actor.start()
  actors.push(actor)
  const oldOperation = vi.fn()
  const runNative = vi.fn(async (_name: string, _data: unknown) => {
    if (options.commandError) {
      if (options.externalEditOnError) {
        model.code = 'unrelated edit'
        model.lastSuccessfulCode = model.code
      }
      throw options.commandError
    }
    if (options.changeCode !== false) model.code = 'after'
    if (options.executeCode !== false) model.lastSuccessfulCode = model.code
    return {
      committedCode: model.code,
      executionSucceeded:
        options.executeCode !== false && !options.executionError,
      ...(options.executionError
        ? { executionError: options.executionError }
        : {}),
    }
  })
  const command = withModelingCommandCompletion(
    {
      name: 'Appearance',
      groupId: 'modeling',
      needsReview: false,
      scopes: ['mode-modeling'],
      machineActor: actor,
      operation: deferOperation(oldOperation),
    },
    model as KclManager,
    () => undefined,
    runNative
  )
  return { actor, command, model, oldOperation, runNative }
}

describe('modeling command completion', () => {
  test('runs the native codemod directly and returns its completed KCL result', async () => {
    const { command, model, oldOperation, runNative } = fixture()
    expect(await runCommand(command, { color: '#ffffff' })).toMatchObject({
      committedCode: 'after',
      executionSucceeded: true,
    })
    expect(runNative).toHaveBeenCalledWith('Appearance', { color: '#ffffff' })
    expect(oldOperation).not.toHaveBeenCalled()
    expect(model.code).toBe('after')
  })

  test('rejects a document change between preparation and execution', async () => {
    const { command, model, runNative } = fixture()
    const prepared = await Effect.runPromise(command.operation.prepare({}))
    model.code = 'another edit'
    expect(await runOperation(prepared)).toMatchObject({
      message: 'The model changed before this command could run. Retry it.',
    })
    expect(runNative).not.toHaveBeenCalled()
  })

  test('reports a command that made no KCL change', async () => {
    const { command } = fixture({ changeCode: false })
    expect(await runCommand(command)).toMatchObject({
      message: 'The command did not change the model.',
    })
  })

  test('reports a KCL change that did not execute', async () => {
    const { command } = fixture({ executeCode: false })
    expect(await runCommand(command)).toMatchObject({
      message: 'The code changed, but the model did not finish executing.',
    })
  })

  test('reports the native execution error after committing KCL', async () => {
    const { command, model } = fixture({
      executionError: new Error('Engine rejected appearance'),
    })
    expect(await runCommand(command)).toMatchObject({
      message: 'Engine rejected appearance',
    })
    expect(model.code).toBe('after')
  })

  test('reports native command failures', async () => {
    const { command } = fixture({
      commandError: new Error('Bad appearance'),
      externalEditOnError: true,
    })
    expect(await runCommand(command)).toMatchObject({
      message: 'Bad appearance',
    })
  })

  test('serializes native commands for the same model', async () => {
    const { command, model, runNative } = fixture()
    let release: () => void = () => undefined
    runNative.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => {
            model.code = 'after'
            model.lastSuccessfulCode = 'after'
            resolve({ committedCode: 'after', executionSucceeded: true })
          }
        })
    )
    const first = runCommand(command)
    await vi.waitFor(() => expect(runNative).toHaveBeenCalledTimes(1))
    expect(await runCommand(command)).toMatchObject({
      message: 'Wait for the current modeling command to finish.',
    })
    release()
    expect(await first).toMatchObject({ executionSucceeded: true })
    expect(runNative).toHaveBeenCalledTimes(1)
  })
})
