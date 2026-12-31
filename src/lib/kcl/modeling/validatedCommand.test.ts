import { describe, expect, it, vi } from 'vitest'
import type { Command } from '@src/lib/commandTypes'
import { deferOperation, runCommand } from '@src/lib/commands/operation'
import { validatedModelingCommand } from '@src/lib/kcl/modeling/validatedCommand'
import type { CommandBarContext } from '@src/machines/commandBarMachine'

describe('validated modeling commands', () => {
  it('checks required fields and values before a direct operation runs', async () => {
    const execute = vi.fn(() => 'applied')
    const command = {
      name: 'Extrude',
      groupId: 'modeling',
      scopes: ['modeling'],
      needsReview: true,
      useModelingDialog: true,
      args: {
        length: {
          inputType: 'number',
          required: true,
          defaultValue: 1,
          validation: async ({ data }: { data: unknown }) =>
            data === 2 ? 'The length is invalid.' : true,
        },
      },
      reviewValidation: vi.fn(async () => undefined),
      operation: deferOperation(execute),
    } as unknown as Command
    const context = {
      commands: [],
      argumentsToSubmit: {},
      argumentDrafts: {},
      programmaticSubmission: false,
      wasmInstancePromise: Promise.resolve({}),
    } as unknown as CommandBarContext
    const checked = validatedModelingCommand(command, () => context)

    expect(await runCommand(checked, {})).toBeInstanceOf(Error)
    expect(await runCommand(checked, { length: 2 })).toMatchObject({
      message: 'The length is invalid.',
    })
    expect(execute).not.toHaveBeenCalled()
    expect(command.reviewValidation).not.toHaveBeenCalled()

    const controller = new AbortController()
    expect(
      await runCommand(checked, { length: 3 }, { signal: controller.signal })
    ).toBe('applied')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith(
      { length: 3 },
      { signal: controller.signal }
    )
  })
})
