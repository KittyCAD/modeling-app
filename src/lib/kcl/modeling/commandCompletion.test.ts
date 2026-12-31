import { Effect } from 'effect'
import { createActor, createMachine } from 'xstate'
import { afterEach, describe, expect, test } from 'vitest'
import type { KclManager } from '@src/lang/KclManager'
import type { Command } from '@src/lib/commandTypes'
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
  options: { changeCode?: boolean; executeCode?: boolean } = {}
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
        idle: { on: { Appearance: 'Applying appearance' } },
        'Applying appearance': {
          after: {
            1: {
              target: 'idle',
              actions: () => {
                if (options.changeCode !== false) {
                  model.code = 'after'
                }
                if (options.executeCode !== false) {
                  model.lastSuccessfulCode = model.code
                }
              },
            },
          },
        },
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
    } as Command,
    model as KclManager,
    () => undefined
  )
  return { actor, command, model }
}

describe('modeling command completion', () => {
  test('waits for a native command and successful KCL execution', async () => {
    const { command, model } = fixture()
    expect(await runCommand(command)).toBeUndefined()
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
})
