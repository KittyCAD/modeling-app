import { deferOperation, runCommand } from '@src/lib/commands/operation'
import { describe, expect, it, vi } from 'vitest'
import { validateGdtText } from '@src/lib/gdtTextValidation'
import { createActor } from 'xstate'
import toast from 'react-hot-toast'

import type { App } from '@src/lib/app'
import { createApplicationCommands } from '@src/lib/commandBarConfigs/applicationCommandConfig'
import type { MachineManager } from '@src/lib/MachineManager'
import type { Command } from '@src/lib/commandTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import type { CommandBarContext } from '@src/machines/commandBarMachine'
import { GLOBAL_COMMAND_SCOPES } from '@src/registry/contracts/commands'

describe('commandBarMachine', () => {
  it('names a second sample from projects in the chosen cloud library', async () => {
    const library = { id: 'mine', type: 'cloud' }
    const run = vi.fn().mockResolvedValue({
      default_file: 'main.kcl',
      address: { type: 'cloud', projectId: 'second' },
    })
    const app = {
      layout: { reset: vi.fn() },
      getCreateProjectLibraryTargets: () => [
        { library, createProject: { run } },
      ],
      registry: {
        get: () => [
          { title: 'ANGLE GAUGE', libraryIds: ['mine'] },
          { title: 'Angle Gauge-1', libraryIds: ['shared'] },
        ],
        required: () => ({ navigate: vi.fn() }),
      },
    } as unknown as App
    const commands = createApplicationCommands({
      app,
      wasmInstance: {} as ModuleType,
    })
    const command = commands.find(({ name }) => name === 'create-a-sample')
    if (!command) throw new Error('Missing Create a sample command')
    const download = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('// sample'))
    try {
      await runCommand(command, {
        sample: 'angle-gauge/main.kcl',
        libraryId: library.id,
      })
      expect(run).toHaveBeenCalledWith(
        expect.objectContaining({
          library,
          requestedProjectTitle: 'Angle Gauge-1',
        })
      )
    } finally {
      download.mockRestore()
    }
  })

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
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [{ ...command, operation: deferOperation(onSubmit) }],
        wasmInstancePromise: Promise.resolve(wasmInstance),
        machineManager: {} as MachineManager,
      },
    }).start()
    try {
      actor.send({
        type: 'Find and select command',
        data: { groupId: 'application', name: 'override-api' },
      })
      expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
      expect(onSubmit).not.toHaveBeenCalled()
      actor.send({ type: 'Submit argument', data: { subdomain: '' } })
      await vi.waitFor(() =>
        expect(onSubmit).toHaveBeenCalledWith({ subdomain: '' })
      )
    } finally {
      actor.stop()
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
      const actor = createActor(commandBarMachine, {
        input: {
          commands: [command],
          wasmInstancePromise: Promise.resolve({} as ModuleType),
          machineManager: {} as MachineManager,
        },
      }).start()
      try {
        actor.send({ type: 'Open' })
        actor.send({
          type: 'Select command',
          data: {
            command,
            ...(prefilled
              ? { argDefaultValues: { note: 'Use "datum A"' } }
              : {}),
          },
        })
        if (!prefilled) {
          actor.send({
            type: 'Submit argument',
            data: { note: 'Use "datum A"' },
          })
        }
        await vi.waitFor(() => {
          expect(
            actor
              .getSnapshot()
              .matches({ 'Gathering arguments': 'Awaiting input' })
          ).toBe(true)
        })
        expect(actor.getSnapshot().context.argumentsToSubmit.note).toBe(
          prefilled ? 'Use "datum A"' : undefined
        )
        expect(onSubmit).not.toHaveBeenCalled()
        actor.send({
          type: 'Submit argument',
          data: { note: 'Use datum A' },
        })
        await vi.waitFor(() =>
          expect(actor.getSnapshot().matches('Review')).toBe(true)
        )
        expect(actor.getSnapshot().context.argumentsToSubmit.note).toBe(
          'Use datum A'
        )
      } finally {
        actor.stop()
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
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()
    try {
      actor.send({ type: 'Open' })
      actor.send({
        type: 'Select command',
        data: { command, argDefaultValues: { name: '\n', framePlane: 'XY' } },
      })
      actor.send({
        type: 'Change current argument',
        data: { arg: { ...command.args.framePlane, name: 'framePlane' } },
      })
      actor.send({ type: 'Submit argument', data: { framePlane: 'XZ' } })
      await vi.waitFor(() => {
        expect(
          actor
            .getSnapshot()
            .matches({ 'Gathering arguments': 'Awaiting input' })
        ).toBe(true)
        expect(actor.getSnapshot().context.currentArgument?.name).toBe('name')
      })
      actor.send({ type: 'Submit argument', data: { name: 'A' } })
      await vi.waitFor(() =>
        expect(actor.getSnapshot().matches('Review')).toBe(true)
      )
    } finally {
      actor.stop()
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
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()
    try {
      actor.send({ type: 'Open' })
      actor.send({ type: 'Select command', data: { command } })
      await vi.waitFor(() =>
        expect(actor.getSnapshot().context.currentArgument?.name).toBe(
          'objects'
        )
      )
      actor.send({
        type: 'Submit argument',
        data: { objects: { graphSelections: [], otherSelections: [] } },
      })
      await vi.waitFor(() => {
        expect(actor.getSnapshot().context.currentArgument?.name).toBe(
          'annotation'
        )
        expect(
          actor
            .getSnapshot()
            .matches({ 'Gathering arguments': 'Awaiting input' })
        ).toBe(true)
      })
      expect(errorToast).not.toHaveBeenCalled()
      actor.send({
        type: 'Submit argument',
        data: { annotation: 'BREAK ALL SHARP EDGES' },
      })
      await vi.waitFor(() =>
        expect(actor.getSnapshot().matches('Review')).toBe(true)
      )
    } finally {
      actor.stop()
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
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()
    const select = () =>
      actor.send({
        type: 'Find and select command',
        data: { name: command.name, groupId: command.groupId },
      })
    try {
      select()
      actor.send({ type: 'Submit argument', data: { name: 'old-title' } })
      await vi.waitFor(() =>
        expect(actor.getSnapshot().context.currentArgument?.name).toBe('units')
      )
      actor.send({
        type: 'Change current argument',
        data: { arg: { ...command.args.name, name: 'name' } },
      })
      actor.send({
        type: 'Update argument draft',
        data: { name: 'name', value: 'my-project' },
      })
      actor.send({
        type: 'Change current argument',
        data: { arg: { ...command.args.units, name: 'units' } },
      })
      actor.send({ type: 'Submit argument', data: { units: 'mm' } })
      await vi.waitFor(() =>
        expect(actor.getSnapshot().context.currentArgument?.name).toBe('name')
      )
      expect(actor.getSnapshot().context.argumentDrafts.name).toBe('my-project')
      expect(actor.getSnapshot().context.argumentsToSubmit.name).toBeUndefined()
      expect(submit).not.toHaveBeenCalled()

      actor.send({ type: 'Submit argument', data: { name: 'my-project' } })
      await vi.waitFor(() =>
        expect(submit).toHaveBeenCalledExactlyOnceWith({
          name: 'my-project',
          units: 'mm',
        })
      )
      select()
      actor.send({
        type: 'Update argument draft',
        data: { name: 'name', value: 'discarded' },
      })
      actor.send({ type: 'Close' })
      select()
      expect(actor.getSnapshot().context.argumentDrafts).toEqual({})
    } finally {
      actor.stop()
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

    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()

    actor.send({ type: 'Open' })
    actor.send({
      type: 'Select command',
      data: {
        command,
        argDefaultValues: {
          nodeToEdit: ['body', 0],
          visible: 'default value',
        },
      },
    })

    expect(actor.getSnapshot().context.argumentsToSubmit).toMatchObject({
      nodeToEdit: ['body', 0],
      visible: 'default value',
    })

    actor.stop()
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
    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()

    try {
      actor.send({ type: 'Open' })
      actor.send({ type: 'Select command', data: { command } })
      actor.send({ type: 'Submit argument', data: { radius: '5' } })

      await vi.waitFor(() => {
        expect(actor.getSnapshot().matches('Review')).toBe(true)
      })
      expect(actor.getSnapshot().context.reviewValidationError).toBe(
        'Unable to validate Fillet. Check your selection and inputs, then try again.'
      )
      expect(submit).not.toHaveBeenCalled()
    } finally {
      actor.stop()
    }
  })

  it.each(['valid', 'invalid'])(
    'revalidates the remaining %s target after clearing an optional URL',
    async (target) => {
      const submit = vi.fn()
      const command = {
        scopes: GLOBAL_COMMAND_SCOPES,
        name: 'Test connection',
        groupId: 'test',
        needsReview: true,
        operation: deferOperation(submit),
        args: {
          target: { inputType: 'string', required: true, skip: true },
          url: { inputType: 'string', required: false },
        },
        reviewValidation: async ({ argumentsToSubmit }) => {
          if (argumentsToSubmit.url) return new Error('Invalid URL')
          if (argumentsToSubmit.target === 'invalid')
            return new Error('Invalid target')
        },
      } satisfies Command
      const actor = createActor(commandBarMachine, {
        input: {
          commands: [command],
          wasmInstancePromise: Promise.resolve({} as ModuleType),
          machineManager: {} as MachineManager,
        },
      }).start()
      try {
        actor.send({ type: 'Open' })
        actor.send({
          type: 'Select command',
          data: { command, argDefaultValues: { target, url: 'invalid-url' } },
        })
        await vi.waitFor(() =>
          expect(actor.getSnapshot().context.reviewValidationError).toBe(
            'Invalid URL'
          )
        )
        actor.send({
          type: 'Remove argument',
          data: { arg: { ...command.args.url, name: 'url' } },
        })
        await vi.waitFor(() =>
          expect(actor.getSnapshot().matches('Review')).toBe(true)
        )
        const { argumentsToSubmit, reviewValidationError } =
          actor.getSnapshot().context
        expect(argumentsToSubmit).toEqual({ target })
        expect(reviewValidationError).toBe(
          target === 'invalid' ? 'Invalid target' : undefined
        )
        expect(submit).not.toHaveBeenCalled()
      } finally {
        actor.stop()
      }
    }
  )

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

    const actor = createActor(commandBarMachine, {
      input: {
        commands: [command],
        wasmInstancePromise: Promise.resolve({} as ModuleType),
        machineManager: {} as MachineManager,
      },
    }).start()

    actor.send({ type: 'Open' })
    actor.send({
      type: 'Select command',
      data: { command },
    })

    await vi.waitFor(() => {
      expect(actor.getSnapshot().matches('Review')).toBe(true)
    })
    expect(actor.getSnapshot().context.reviewValidationError).toBe(
      reviewError.message
    )
    expect(actor.getSnapshot().context.reviewValidationDetails).toEqual(
      reviewDetails
    )

    actor.send({ type: 'Close' })
    expect(actor.getSnapshot().context.reviewValidationError).toBeUndefined()
    expect(actor.getSnapshot().context.reviewValidationDetails).toBeUndefined()

    actor.send({ type: 'Open' })
    actor.send({
      type: 'Select command',
      data: { command },
    })

    await vi.waitFor(() => {
      expect(actor.getSnapshot().matches('Review')).toBe(true)
    })
    expect(actor.getSnapshot().context.reviewValidationDetails).toEqual(
      reviewDetails
    )

    actor.send({
      type: 'Submit command',
      output: {
        argumentsToSubmit: actor.getSnapshot().context.argumentsToSubmit,
      },
    })
    expect(actor.getSnapshot().context.reviewValidationError).toBeUndefined()
    expect(actor.getSnapshot().context.reviewValidationDetails).toBeUndefined()
    expect(submit).toHaveBeenCalledOnce()

    actor.stop()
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

    function startActor(commands: Command[]) {
      return createActor(commandBarMachine, {
        input: {
          commands,
          wasmInstancePromise: Promise.resolve({} as ModuleType),
          machineManager: {} as MachineManager,
        },
      }).start()
    }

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
      const actor = startActor([command])
      try {
        actor.send({
          type: 'Find and select command',
          data: { name: command.name, groupId: command.groupId },
        })
        const submitDraft = (name: string) =>
          actor.send({
            type: 'Submit command from dialog',
            data: { argumentsToSubmit: { name } },
          })
        submitDraft('duplicate')
        await vi.waitFor(() => {
          expect(validation).toHaveBeenCalledOnce()
          expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
        })
        expect(submit).not.toHaveBeenCalled()
        expect(validation).toHaveBeenCalledWith(
          expect.objectContaining({ data: 'duplicate' })
        )
        expect(actor.getSnapshot().context.reviewValidationError).toBe(
          'This variable name is already in use.'
        )

        submitDraft('invalid geometry')
        await vi.waitFor(() => {
          expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
          expect(actor.getSnapshot().context.reviewValidationError).toBe(
            'The codemod could not execute.'
          )
        })
        expect(submit).not.toHaveBeenCalled()
        expect(toastError).not.toHaveBeenCalled()

        actor.send({ type: 'Dialog draft changed' })
        expect(
          actor.getSnapshot().context.reviewValidationError
        ).toBeUndefined()
        expect(
          actor.getSnapshot().context.reviewValidationDetails
        ).toBeUndefined()

        submitDraft('unique')
        await vi.waitFor(() =>
          expect(submit).toHaveBeenCalledExactlyOnceWith({
            name: 'unique',
          })
        )
      } finally {
        actor.stop()
        toastError.mockRestore()
      }
    })

    it('keeps flag-off commands on the command palette submission path', () => {
      const submit = vi.fn()
      const command = {
        ...createDialogCommand('Legacy', submit),
        useModelingDialog: false,
      }
      const actor = startActor([command])
      actor.send({
        type: 'Find and select command',
        data: { name: command.name, groupId: command.groupId },
      })
      actor.send({
        type: 'Submit command from dialog',
        data: {
          argumentsToSubmit: { name: 'dialog value' },
        },
      })

      expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
      expect(actor.getSnapshot().context.argumentsToSubmit.name).toBeUndefined()
      expect(submit).not.toHaveBeenCalled()
      actor.stop()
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
      const actor = startActor([command])
      try {
        actor.send({
          type: 'Find and select command',
          data: { name: command.name, groupId: command.groupId },
        })
        actor.send({
          type: 'Submit command from dialog',
          data: { argumentsToSubmit: { name: 'stale' } },
        })
        expect(
          actor.getSnapshot().matches('Checking Arguments for Dialog')
        ).toBe(true)
        actor.send({ type: 'Dialog draft changed' })
        expect(actor.getSnapshot().matches('Gathering arguments')).toBe(true)
        actor.send({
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
        expect(actor.getSnapshot().context.argumentsToSubmit.name).toBe(
          'current'
        )
        actor.send({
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
        actor.stop()
      }
    })
  })
})
