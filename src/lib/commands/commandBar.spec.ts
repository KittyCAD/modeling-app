import { deferOperation } from '@src/lib/commands/operation'
import { describe, expect, it, vi } from 'vitest'
import { validateGdtText } from '@src/lib/gdtTextValidation'
import toast from 'react-hot-toast'

import type { App } from '@src/lib/app'
import { createApplicationCommands } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import type { MachineManager } from '@src/lib/MachineManager'
import type { Command } from '@src/lib/commandTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { createCommandBar } from '@src/lib/commands/commandBar'
import type { CommandBarContext } from '@src/lib/commands/commandBar'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

describe('createCommandBar', () => {
  it('opens the API override input and accepts an explicit blank submit', async () => {
    const wasmInstance = {} as ModuleType
    vi.stubGlobal('navigator', { userAgent: 'Electron' })
    const commands = createApplicationCommands({
      app: { layout: { reset: vi.fn() } } as unknown as App,
      wasmInstance,
    })
    const command = commands.find(({ name }) => name === 'override-api')
    if (!command) throw new Error('Missing Override API command')
    const onSubmit = vi.fn()
    const bar = createCommandBar({
      commands: [{ ...command, operation: deferOperation(onSubmit) }],
      wasmInstancePromise: Promise.resolve(wasmInstance),
      machineManager: {} as MachineManager,
    })
    try {
      bar.send({
        type: 'Find and select command',
        data: { groupId: 'application', name: 'override-api' },
      })
      expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
      expect(onSubmit).not.toHaveBeenCalled()
      bar.send({ type: 'Submit argument', data: { subdomain: '' } })
      await vi.waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith({ subdomain: '' })
      )
    } finally {
      bar.dispose()
      vi.unstubAllGlobals()
    }
  })

  it.each([false, true])(
    'keeps invalid GDT text at the input step and accepts a corrected value (prefilled: %s)',
    async (prefilled) => {
      const onSubmit = vi.fn()
      const command = {
        scopes: GLOBAL_COMMAND_SCOPES,
        name: 'Test GDT Note',
        groupId: 'test',
        needsReview: true,
        operation: deferOperation(onSubmit),
        args: {
          note: {
            inputType: 'text',
            required: true,
            validation: ({ data }) => validateGdtText({ data: data.note }),
          },
        },
      } satisfies Command
      const bar = createCommandBar({
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      })
      try {
        bar.send({ type: 'Open' })
        bar.send({
          type: 'Select command',
          data: {
            command,
            ...(prefilled
              ? { argDefaultValues: { note: 'Use "datum A"' } }
              : {}),
          },
        })
        if (!prefilled) {
          bar.send({
            type: 'Submit argument',
            data: { note: 'Use "datum A"' },
          })
        }
        await vi.waitFor(() => {
          expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
        })
        expect(bar.context.peek().argumentsToSubmit.note).toBe(
          prefilled ? 'Use "datum A"' : undefined
        )
        expect(onSubmit).not.toHaveBeenCalled()
        bar.send({
          type: 'Submit argument',
          data: { note: 'Use datum A' },
        })
        await vi.waitFor(() => expect(bar.phase.peek() === 'Review').toBe(true))
        expect(bar.context.peek().argumentsToSubmit.note).toBe('Use datum A')
      } finally {
        bar.dispose()
      }
    }
  )
  it('validates an existing datum name when only its frame plane changes', async () => {
    const submit = vi.fn()
    const command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Test GDT Datum',
      groupId: 'test',
      needsReview: true,
      operation: deferOperation(submit),
      args: {
        name: {
          inputType: 'string',
          required: true,
          validation: ({ data }) => validateGdtText({ data: data.name }),
        },
        framePlane: { inputType: 'string', required: false },
      },
    } satisfies Command
    const bar = createCommandBar({
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    })
    try {
      bar.send({ type: 'Open' })
      bar.send({
        type: 'Select command',
        data: { command, argDefaultValues: { name: '\n', framePlane: 'XY' } },
      })
      bar.send({
        type: 'Change current argument',
        data: { arg: { ...command.args.framePlane, name: 'framePlane' } },
      })
      bar.send({ type: 'Submit argument', data: { framePlane: 'XZ' } })
      await vi.waitFor(() => {
        expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
        expect(bar.context.peek().currentArgument?.name).toBe('name')
      })
      bar.send({ type: 'Submit argument', data: { name: 'A' } })
      await vi.waitFor(() => expect(bar.phase.peek() === 'Review').toBe(true))
    } finally {
      bar.dispose()
    }
  })

  it('does not validate annotation text before the user reaches that input', async () => {
    const errorToast = vi.spyOn(toast, 'error')
    const submit = vi.fn()
    const command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Test GDT Annotation',
      groupId: 'test',
      needsReview: true,
      operation: deferOperation(submit),
      args: {
        objects: {
          inputType: 'selection',
          required: true,
          multiple: true,
          selectionTypes: ['wall'],
        },
        annotation: {
          inputType: 'text',
          required: true,
          validation: ({ data }) => validateGdtText({ data: data.annotation }),
        },
      },
    } satisfies Command
    const bar = createCommandBar({
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    })
    try {
      bar.send({ type: 'Open' })
      bar.send({ type: 'Select command', data: { command } })
      await vi.waitFor(() =>
        expect(bar.context.peek().currentArgument?.name).toBe('objects')
      )
      bar.send({
        type: 'Submit argument',
        data: { objects: { graphSelections: [], otherSelections: [] } },
      })
      await vi.waitFor(() => {
        expect(bar.context.peek().currentArgument?.name).toBe('annotation')
        expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
      })
      expect(errorToast).not.toHaveBeenCalled()
      bar.send({
        type: 'Submit argument',
        data: { annotation: 'BREAK ALL SHARP EDGES' },
      })
      await vi.waitFor(() => expect(bar.phase.peek() === 'Review').toBe(true))
    } finally {
      bar.dispose()
      errorToast.mockRestore()
    }
  })
  it('retains text drafts across argument switches without submitting stale values', async () => {
    const submit = vi.fn()
    const command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Test command',
      groupId: 'test',
      needsReview: false,
      operation: deferOperation(submit),
      args: {
        name: { inputType: 'string', required: true, defaultValue: 'untitled' },
        units: {
          inputType: 'options',
          required: true,
          options: [{ name: 'Millimeters', value: 'mm' }],
        },
      },
    } satisfies Command
    const bar = createCommandBar({
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    })
    const select = () =>
      bar.send({
        type: 'Find and select command',
        data: { name: command.name, groupId: command.groupId },
      })
    try {
      select()
      bar.send({ type: 'Submit argument', data: { name: 'old-title' } })
      await vi.waitFor(() =>
        expect(bar.context.peek().currentArgument?.name).toBe('units')
      )
      bar.send({
        type: 'Change current argument',
        data: { arg: { ...command.args.name, name: 'name' } },
      })
      bar.send({
        type: 'Update argument draft',
        data: { name: 'name', value: 'my-project' },
      })
      bar.send({
        type: 'Change current argument',
        data: { arg: { ...command.args.units, name: 'units' } },
      })
      bar.send({ type: 'Submit argument', data: { units: 'mm' } })
      await vi.waitFor(() =>
        expect(bar.context.peek().currentArgument?.name).toBe('name')
      )
      expect(bar.context.peek().argumentDrafts.name).toBe('my-project')
      expect(bar.context.peek().argumentsToSubmit.name).toBeUndefined()
      expect(submit).not.toHaveBeenCalled()

      bar.send({ type: 'Submit argument', data: { name: 'my-project' } })
      await vi.waitFor(() =>
        expect(submit).toHaveBeenCalledExactlyOnceWith({
          name: 'my-project',
          units: 'mm',
        })
      )
      select()
      bar.send({
        type: 'Update argument draft',
        data: { name: 'name', value: 'discarded' },
      })
      bar.send({ type: 'Close' })
      select()
      expect(bar.context.peek().argumentDrafts).toEqual({})
    } finally {
      bar.dispose()
    }
  })

  it('preserves hidden default values that are not declared command args', () => {
    const submit = vi.fn()
    const command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Test command',
      groupId: 'test',
      needsReview: false,
      operation: deferOperation(submit),
      args: {
        visible: {
          inputType: 'string',
          required: false,
          hidden: (context) => Boolean(context.argumentsToSubmit.nodeToEdit),
        },
      },
    } satisfies Command

    const bar = createCommandBar({
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    })

    bar.send({ type: 'Open' })
    bar.send({
      type: 'Select command',
      data: {
        command,
        argDefaultValues: {
          nodeToEdit: ['body', 0],
          visible: 'default value',
        },
      },
    })

    expect(bar.context.peek().argumentsToSubmit).toMatchObject({
      nodeToEdit: ['body', 0],
      visible: 'default value',
    })

    bar.dispose()
  })

  it('shows an error when review validation throws after Continue', async () => {
    const submit = vi.fn()
    const command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Fillet',
      groupId: 'test',
      needsReview: true,
      reviewValidation: vi
        .fn()
        .mockRejectedValue(new TypeError('Missing node')),
      operation: deferOperation(submit),
      args: {
        radius: { inputType: 'string', required: true },
      },
    } satisfies Command
    const bar = createCommandBar({
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    })

    try {
      bar.send({ type: 'Open' })
      bar.send({ type: 'Select command', data: { command } })
      bar.send({ type: 'Submit argument', data: { radius: '5' } })

      await vi.waitFor(() => {
        expect(bar.phase.peek() === 'Review').toBe(true)
      })
      expect(bar.context.peek().reviewValidationError).toBe(
        'Unable to validate Fillet. Check your selection and inputs, then try again.'
      )
      expect(submit).not.toHaveBeenCalled()
    } finally {
      bar.dispose()
    }
  })

  it('clears codemod review details when review is closed or submitted', async () => {
    const reviewDetails = {
      type: 'codemod' as const,
      currentCode: 'x = 1',
      proposedCode: 'x = 2',
    }
    const reviewError = Object.assign(new Error('Mock execution failed'), {
      reviewDetails,
    })
    const submit = vi.fn()
    const command = {
      scopes: GLOBAL_COMMAND_SCOPES,
      name: 'Test codemod',
      groupId: 'test',
      needsReview: true,
      reviewValidation: vi.fn().mockResolvedValue(reviewError),
      operation: deferOperation(submit),
      args: {
        optional: {
          inputType: 'string',
          required: false,
        },
      },
    } satisfies Command

    const bar = createCommandBar({
      commands: [command],
      wasmInstancePromise: Promise.resolve({} as ModuleType),
      machineManager: {} as MachineManager,
    })

    bar.send({ type: 'Open' })
    bar.send({
      type: 'Select command',
      data: { command },
    })

    await vi.waitFor(() => {
      expect(bar.phase.peek() === 'Review').toBe(true)
    })
    expect(bar.context.peek().reviewValidationError).toBe(reviewError.message)
    expect(bar.context.peek().reviewValidationDetails).toEqual(reviewDetails)

    bar.send({ type: 'Close' })
    expect(bar.context.peek().reviewValidationError).toBeUndefined()
    expect(bar.context.peek().reviewValidationDetails).toBeUndefined()

    bar.send({ type: 'Open' })
    bar.send({
      type: 'Select command',
      data: { command },
    })

    await vi.waitFor(() => {
      expect(bar.phase.peek() === 'Review').toBe(true)
    })
    expect(bar.context.peek().reviewValidationDetails).toEqual(reviewDetails)

    bar.send({
      type: 'Submit command',
      output: {
        argumentsToSubmit: bar.context.peek().argumentsToSubmit,
      },
    })
    expect(bar.context.peek().reviewValidationError).toBeUndefined()
    expect(bar.context.peek().reviewValidationDetails).toBeUndefined()
    expect(submit).toHaveBeenCalledOnce()

    bar.dispose()
  })
  describe('dialog submission', () => {
    function createDialogCommand(name: string, submit: () => void): Command {
      return {
        scopes: GLOBAL_COMMAND_SCOPES,
        name,
        groupId: 'modeling',
        useModelingDialog: true,
        needsReview: false,
        operation: deferOperation(submit),
        args: {
          name: { inputType: 'string', required: true },
        },
      }
    }

    function openBar(commands: Command[]) {
      return createCommandBar({
        commands,
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      })
    }

    it('ignores review results from a previous opening of the same command', async () => {
      const pending = Promise.withResolvers<undefined>()
      const submit = vi.fn()
      const command = {
        ...createDialogCommand('Clone', submit),
        needsReview: true,
        reviewValidation: vi.fn(() => pending.promise),
      }
      const bar = openBar([command])
      const open = () =>
        bar.send({
          type: 'Find and select command',
          data: { name: command.name, groupId: command.groupId },
        })
      open()
      bar.send({
        type: 'Submit command from dialog',
        data: { argumentsToSubmit: { name: 'old' } },
      })
      expect(command.reviewValidation).toHaveBeenCalledOnce()
      const first = bar.dialog.peek()
      open()
      expect(bar.dialog.peek()).not.toBe(first)
      first?.close()
      first?.submit({ name: 'stale' })
      pending.resolve(undefined)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(submit).not.toHaveBeenCalled()
      expect(bar.phase.peek()).toBe('Gathering arguments')
      expect(bar.context.peek().argumentsToSubmit.name).toBeUndefined()
      bar.dispose()
    })

    it('keeps argument and codemod validation failures editable', async () => {
      const toastError = vi.spyOn(toast, 'error').mockReturnValue('error')
      const validation = vi.fn(async ({ data }: { data: unknown }) =>
        data === 'duplicate' ? 'This variable name is already in use.' : true
      )
      const submit = vi.fn()
      const command = {
        ...createDialogCommand('Clone', submit),
        needsReview: true,
        reviewValidation: async (context: CommandBarContext) =>
          context.argumentsToSubmit.name === 'invalid geometry'
            ? new Error('The codemod could not execute.')
            : undefined,
        args: { name: { inputType: 'string', required: true, validation } },
      } satisfies Command
      const bar = openBar([command])
      try {
        bar.send({
          type: 'Find and select command',
          data: { name: command.name, groupId: command.groupId },
        })
        const submitDraft = (name: string) =>
          bar.send({
            type: 'Submit command from dialog',
            data: { argumentsToSubmit: { name } },
          })
        submitDraft('duplicate')
        await vi.waitFor(() => {
          expect(validation).toHaveBeenCalledOnce()
          expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
        })
        expect(submit).not.toHaveBeenCalled()
        expect(validation).toHaveBeenCalledWith(
          expect.objectContaining({ data: 'duplicate' })
        )
        expect(bar.context.peek().reviewValidationError).toBe(
          'This variable name is already in use.'
        )

        submitDraft('invalid geometry')
        await vi.waitFor(() => {
          expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
          expect(bar.context.peek().reviewValidationError).toBe(
            'The codemod could not execute.'
          )
        })
        expect(submit).not.toHaveBeenCalled()
        expect(toastError).not.toHaveBeenCalled()

        bar.send({ type: 'Dialog draft changed' })
        expect(bar.context.peek().reviewValidationError).toBeUndefined()
        expect(bar.context.peek().reviewValidationDetails).toBeUndefined()

        submitDraft('unique')
        await vi.waitFor(() =>
          expect(submit).toHaveBeenCalledExactlyOnceWith({
            name: 'unique',
          })
        )
      } finally {
        bar.dispose()
        toastError.mockRestore()
      }
    })

    it('keeps flag-off commands on the command palette submission path', () => {
      const submit = vi.fn()
      const command = {
        ...createDialogCommand('Legacy', submit),
        useModelingDialog: false,
      }
      const bar = openBar([command])
      bar.send({
        type: 'Find and select command',
        data: { name: command.name, groupId: command.groupId },
      })
      bar.send({
        type: 'Submit command from dialog',
        data: {
          argumentsToSubmit: { name: 'dialog value' },
        },
      })

      expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
      expect(bar.context.peek().argumentsToSubmit.name).toBeUndefined()
      expect(submit).not.toHaveBeenCalled()
      bar.dispose()
    })

    it('cancels pending validation when another edit opens', async () => {
      let finishValidation!: (result: true) => void
      const validation = new Promise<true>((resolve) => {
        finishValidation = resolve
      })
      const submit = vi.fn()
      const command = {
        ...createDialogCommand('Extrude', submit),
        args: {
          name: {
            inputType: 'string',
            required: true,
            validation: ({ data }: { data: unknown }) =>
              data === 'stale' ? validation : Promise.resolve(true),
          },
        },
      } satisfies Command
      const bar = openBar([command])
      try {
        bar.send({
          type: 'Find and select command',
          data: { name: command.name, groupId: command.groupId },
        })
        bar.send({
          type: 'Submit command from dialog',
          data: { argumentsToSubmit: { name: 'stale' } },
        })
        expect(bar.phase.peek() === 'Checking Arguments for Dialog').toBe(true)
        bar.send({ type: 'Dialog draft changed' })
        expect(bar.phase.peek() === 'Gathering arguments').toBe(true)
        bar.send({
          type: 'Find and select command',
          data: {
            name: command.name,
            groupId: command.groupId,
            argDefaultValues: { name: 'current' },
          },
        })
        finishValidation(true)
        await validation
        await Promise.resolve()
        expect(submit).not.toHaveBeenCalled()
        expect(bar.context.peek().argumentsToSubmit.name).toBe('current')
        bar.send({
          type: 'Submit command from dialog',
          data: {
            argumentsToSubmit: { name: 'updated' },
          },
        })
        await vi.waitFor(() =>
          expect(submit).toHaveBeenCalledExactlyOnceWith({
            name: 'updated',
          })
        )
      } finally {
        bar.dispose()
      }
    })
  })
})
