import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'

import { initializeArguments } from '@src/components/ModelingDialog/arguments'
import type { MachineManager } from '@src/lib/MachineManager'
import type { Command } from '@src/lib/commandTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { interpretLocalModelingResponse } from '@src/lib/localModelingCommand'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

describe('local modeling suggestion handoff', () => {
  it.each([
    ['Fillet', 'selection', 'radius', 'Round these edges by 2mm'],
    ['Shell', 'faces', 'thickness', 'Hollow this with 1.5mm walls'],
    ['Extrude', 'sketches', 'length', 'Extrude this sketch 20mm'],
  ] as const)(
    'prefills %s while leaving geometry selection and submission to its dialog',
    async (name, selectionName, argument, prompt) => {
      const onSubmit = vi.fn()
      const command = {
        name,
        groupId: 'modeling',
        scopes: GLOBAL_COMMAND_SCOPES,
        useModelingDialog: true,
        needsReview: true,
        args: {
          [selectionName]: {
            inputType: 'selection',
            required: true,
            selectionTypes: ['segment'],
            multiple: true,
          },
          [argument]: { inputType: 'kcl', required: true },
        },
        onSubmit,
      } satisfies Command
      const actor = createActor(commandBarMachine, {
        input: {
          commands: [command],
          wasmInstancePromise: Promise.resolve({} as ModuleType),
          machineManager: {} as MachineManager,
        },
      }).start()
      try {
        const result = interpretLocalModelingResponse(
          prompt,
          JSON.stringify({ command: name })
        )
        expect(result.status).toBe('suggested')
        if (result.status !== 'suggested') return
        actor.send({ type: 'Open' })
        actor.send({
          type: 'Select command',
          data: {
            command,
            argDefaultValues: {
              [result.suggestion.argument]: result.suggestion.expression,
            },
          },
        })
        expect(actor.getSnapshot().context.selectedCommand).toBe(command)
        expect(actor.getSnapshot().context.argumentsToSubmit).toMatchObject({
          [argument]: result.suggestion.expression,
        })
        expect(
          actor.getSnapshot().context.argumentsToSubmit[selectionName]
        ).toBeUndefined()
        const dialogValues = await initializeArguments(
          actor.getSnapshot().context
        )
        expect(dialogValues[argument]).toBe(result.suggestion.expression)
        expect(dialogValues[selectionName]).toBeUndefined()
        expect(onSubmit).not.toHaveBeenCalled()
      } finally {
        actor.stop()
      }
    }
  )
})
