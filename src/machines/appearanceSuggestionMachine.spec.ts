import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'

import { createLiteral } from '@src/lang/create'
import type { MachineManager } from '@src/lib/MachineManager'
import type { Command, KclCommandValue } from '@src/lib/commandTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

describe('Appearance suggestion handoff', () => {
  const wasmInstance = {} as ModuleType

  function percent(value: number): KclCommandValue {
    return {
      valueAst: createLiteral(value, wasmInstance),
      valueText: String(value),
      valueCalculated: String(value),
    }
  }

  function appearanceCommand(onSubmit: Command['onSubmit']) {
    return {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Appearance',
      groupId: 'modeling',
      needsReview: true,
      onSubmit,
      args: {
        objects: { inputType: 'string', required: true },
        color: { inputType: 'color', required: true },
        backfaceColor: { inputType: 'color', required: false },
        metalness: { inputType: 'kcl', required: false },
        roughness: { inputType: 'kcl', required: false },
        opacity: { inputType: 'kcl', required: false },
      },
    } satisfies Command
  }

  it('keeps selection and existing options, then enters review without applying', async () => {
    const onSubmit = vi.fn()
    const command = appearanceCommand(onSubmit)
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve(wasmInstance),
        machineManager: {} as MachineManager,
      },
    }).start()
    try {
      actor.send({ type: 'Open' })
      actor.send({
        type: 'Select command',
        data: {
          command,
          argDefaultValues: {
            objects: 'selected solid',
            nodeToEdit: 'existing node',
            backfaceColor: '#F0F0F0',
          },
        },
      })
      expect(actor.getSnapshot().context.currentArgument?.name).toBe('color')
      actor.send({
        type: 'Apply appearance suggestion',
        data: {
          color: '#202020',
          metalness: percent(0),
          roughness: percent(80),
          opacity: percent(100),
        },
      })
      await vi.waitFor(() =>
        expect(actor.getSnapshot().matches('Review')).toBe(true)
      )
      expect(actor.getSnapshot().context.argumentsToSubmit).toMatchObject({
        objects: 'selected solid',
        nodeToEdit: 'existing node',
        backfaceColor: '#F0F0F0',
        color: '#202020',
        metalness: { valueText: '0' },
        roughness: { valueText: '80' },
        opacity: { valueText: '100' },
      })
      expect(onSubmit).not.toHaveBeenCalled()
      actor.send({
        type: 'Submit command',
        output: {
          argumentsToSubmit: actor.getSnapshot().context.argumentsToSubmit,
        },
      })
      expect(onSubmit).toHaveBeenCalledTimes(1)
      expect(onSubmit.mock.calls[0][0]).toMatchObject({
        objects: 'selected solid',
        nodeToEdit: 'existing node',
        backfaceColor: '#F0F0F0',
        color: '#202020',
        metalness: { valueText: '0' },
        roughness: { valueText: '80' },
        opacity: { valueText: '100' },
      })
    } finally {
      actor.stop()
    }
  })

  it('does not accept a suggestion before reaching the color argument', () => {
    const command = appearanceCommand(vi.fn())
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve(wasmInstance),
        machineManager: {} as MachineManager,
      },
    }).start()
    try {
      actor.send({ type: 'Open' })
      actor.send({ type: 'Select command', data: { command } })
      expect(actor.getSnapshot().context.currentArgument?.name).toBe('objects')
      actor.send({
        type: 'Apply appearance suggestion',
        data: {
          color: '#202020',
          metalness: percent(0),
          roughness: percent(80),
          opacity: percent(100),
        },
      })
      expect(
        actor.getSnapshot().context.argumentsToSubmit.color
      ).toBeUndefined()
      expect(
        actor.getSnapshot().matches({ 'Gathering arguments': 'Awaiting input' })
      ).toBe(true)
    } finally {
      actor.stop()
    }
  })
})
