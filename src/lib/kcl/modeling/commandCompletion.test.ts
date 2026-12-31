import { Effect } from 'effect'
import { createActor, createMachine, fromPromise } from 'xstate'
import { afterEach, describe, expect, test } from 'vitest'
import type { KclManager } from '@src/lang/KclManager'
import {
  deferOperation,
  runCommand,
  runOperation,
} from '@src/lib/commands/operation'
import { withModelingCommandCompletion } from '@src/lib/kcl/modeling/commandCompletion'

const actors: ReturnType<typeof createActor>[] = []
afterEach(() => {
  for (const actor of actors.splice(0)) {
    actor.stop()
  }
})

function fixture(
  options: {
    changeCode?: boolean
    executeCode?: boolean
    executionError?: Error
    reportReceipt?: boolean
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
      states: {
        idle: { on: { Appearance: 'Applying legacy codemod' } },
        'Applying legacy codemod': {
          invoke: {
            id: 'legacyCodemod',
            src: 'appearance',
            onDone: 'idle',
            onError: 'idle',
          },
        },
      },
    }).provide({
      actors: {
        appearance: fromPromise(async () => {
          await new Promise((resolve) => setTimeout(resolve, 1))
          if (options.commandError) {
            if (options.externalEditOnError) {
              model.code = 'unrelated edit'
              model.lastSuccessfulCode = model.code
            }
            throw options.commandError
          }
          if (options.changeCode !== false) model.code = 'after'
          if (options.executeCode !== false) {
            model.lastSuccessfulCode = model.code
          }
          if (options.reportReceipt === false) return
          return {
            receipt: {
              committedCode: model.code,
              executionSucceeded:
                options.executeCode !== false && !options.executionError,
              ...(options.executionError
                ? { executionError: options.executionError }
                : {}),
            },
          }
        }),
      },
    })
  )
  actor.start()
  actors.push(actor)
  const command = withModelingCommandCompletion(
    {
      name: 'Appearance',
      groupId: 'modeling',
      needsReview: false,
      scopes: ['mode-modeling'],
      machineActor: actor,
      operation: deferOperation(() => actor.send({ type: 'Appearance' })),
    },
    model as KclManager,
    () => undefined
  )
  return { actor, command, model }
}

describe('modeling command completion', () => {
  test('waits for a native command and successful KCL execution', async () => {
    const { command, model } = fixture()
    expect(await runCommand(command)).toMatchObject({
      committedCode: 'after',
      executionSucceeded: true,
    })
    expect(model.code).toBe('after')
  })

  test('rejects a document change between preparation and execution', async () => {
    const { actor, command, model } = fixture()
    const prepared = await Effect.runPromise(command.operation.prepare({}))
    model.code = 'another edit'
    expect(await runOperation(prepared)).toMatchObject({
      message: 'The model changed before this command could run. Retry it.',
    })
    expect(actor.getSnapshot().matches('idle')).toBe(true)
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

  test('does not count a command without a native result as applied', async () => {
    const { command } = fixture({ reportReceipt: false })
    expect(await runCommand(command)).toMatchObject({
      message: 'The modeling command did not report its result.',
    })
  })

  test('reports the invoked command failure', async () => {
    const { command } = fixture({
      commandError: new Error('Bad appearance'),
      externalEditOnError: true,
    })
    expect(await runCommand(command)).toMatchObject({
      message: 'Bad appearance',
    })
  })
})
