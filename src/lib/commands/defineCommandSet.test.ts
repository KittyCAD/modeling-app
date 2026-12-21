import { deferOperation } from '@src/lib/commands/operation'
import { runCommand } from '@src/lib/commands/operation'
import { signal } from '@preact/signals-core'
import { expect, it, vi } from 'vitest'
import { MachineManager } from '@src/lib/MachineManager'
import { defineCommandSet } from '@src/lib/commands/defineCommandSet'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { createCommandBar } from '@src/lib/commands/commandBar'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

vi.mock('@src/lib/boot', () => ({ app: {} }))

function fixture(forceDisable = false) {
  const reviewInputs = { preview: vi.fn() }

  const target = signal({ completed: 0 })
  const commands = createCommandBar({
    commands: [],
    wasmInstancePromise: Promise.resolve({} as ModuleType),
    machineManager: new MachineManager(),
  })
  const registered = defineCommandSet<
    {
      id: string
      event: { type: 'Perform' }
      context: { completed: number }
      review: typeof reviewInputs
    },
    { Perform: Record<string, never> }
  >({
    reviewInputs,
    groupId: 'modeling',
    target,

    operation: deferOperation(() => {
      target.value = { completed: target.peek().completed + 1 }
    }),
    commandBarConfig: {
      Perform: {
        description: 'Perform an operation',
        reviewValidation: async (_, inputs) => {
          inputs.preview()
          return undefined
        },
      },
    },
    scopes: GLOBAL_COMMAND_SCOPES,
    forceDisable,
    showExperimentalCommands: false,
  })
  commands.send({ type: 'Add commands', data: { commands: registered } })
  const unregister = () =>
    commands.send({ type: 'Remove commands', data: { commands: registered } })
  return { target, commands, unregister, reviewInputs }
}

it('routes the same command to its owning view and removes only that view’s registration', async () => {
  const first = fixture(),
    second = fixture()
  try {
    const command = first.commands.commands.peek()[0]
    await runCommand(command)
    expect(first.target.peek().completed).toBe(1)
    expect(second.target.peek().completed).toBe(0)
    expect(command.useModelingDialog).toBe(true)
    first.unregister()
    expect(first.commands.commands.peek()).toEqual([])
    const siblingCommand = second.commands.commands.peek()[0]
    await runCommand(siblingCommand)
    expect(second.target.peek().completed).toBe(1)
  } finally {
    for (const view of [first, second]) {
      view.unregister()
      view.commands.dispose()
    }
  }
})

it('keeps readiness local to the command owner', () => {
  const first = fixture(true),
    second = fixture()
  try {
    expect(first.commands.commands.peek()[0].disabled).toBe(true)
    expect(second.commands.commands.peek()[0].disabled).toBe(false)
  } finally {
    for (const view of [first, second]) {
      view.unregister()
      view.commands.dispose()
    }
  }
})

it('binds review to the owning view without exposing review inputs to fields', async () => {
  const view = fixture()
  try {
    const command = view.commands.commands.peek()[0]
    await command.reviewValidation?.(view.commands.context.peek())
    expect(view.reviewInputs.preview).toHaveBeenCalledOnce()
    expect(command.target?.peek()).toEqual({ completed: 0 })
  } finally {
    view.commands.dispose()
  }
})
