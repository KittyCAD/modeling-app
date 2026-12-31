import { runCommand } from '@src/lib/commands/operation'
import type {
  Command,
  CommandArgument,
  CommandArgumentWithName,
  CommandReviewValidationDetails,
} from '@src/lib/commandTypes'
import {
  getCommandArgumentKclValuesOnly,
  isCommandSubmitPromise,
  dialogSubmissionCommand,
  isModelingDialogCommand,
} from '@src/lib/commandUtils'
import { isDesktop } from '@src/lib/isDesktop'
import { Effect } from 'effect'
import { checkArguments, checkInput } from '@src/lib/commands/arguments'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import toast from 'react-hot-toast'
import { assertEvent, assign, fromPromise, setup } from 'xstate'
import type { ActorRefFrom } from 'xstate'

function prepareSelectedCommand(command: Command): Command | undefined {
  return command.prepare ? command.prepare() : command
}

export type CommandBarActorType = ActorRefFrom<typeof commandBarMachine>

function handleCommandSubmitResult(commandName: string, result: unknown) {
  if (!result) return

  if (isCommandSubmitPromise(result)) {
    Promise.resolve(result)
      .then((resolved) => {
        if (resolved instanceof Error) {
          toast.error(resolved.message)
        }
      })
      .catch((error: unknown) => {
        reportRejection(error)
        toast.error(`Failed to execute command: ${commandName}`)
      })
    return
  }

  if (result instanceof Error) {
    toast.error(result.message)
  }
}

export type CommandBarInput = {
  commands: Command[]
  wasmInstancePromise: Promise<ModuleType>
}
export type CommandBarContext = CommandBarInput & {
  selectedCommand?: Command
  currentArgument?: CommandArgument<unknown> & { name: string }
  argumentsToSubmit: { [x: string]: unknown }
  argumentDrafts: Record<string, string | undefined>
  programmaticSubmission: boolean
  reviewValidationError?: string
  reviewValidationDetails?: CommandReviewValidationDetails
}

export type CommandBarMachineEvent =
  | { type: 'Open' }
  | { type: 'Close' }
  | { type: 'Clear' }
  | {
      type: 'Select command'
      data: {
        command: Command
        argDefaultValues?: { [x: string]: unknown }
        submitIfComplete?: boolean
      }
    }
  | { type: 'Deselect command' }
  | {
      type: 'Submit command'
      output: { argumentsToSubmit: { [x: string]: unknown } }
    }
  | {
      type: 'Submit command from dialog'
      data: {
        argumentsToSubmit: Record<string, unknown>
      }
    }
  | {
      type: 'Submit command programmatically'
      data: {
        argumentsToSubmit: Record<string, unknown>
      }
    }
  | { type: 'Dialog draft changed' }
  | {
      type: 'Add argument'
      data: { argument: CommandArgumentWithName<unknown> }
    }
  | {
      type: 'Remove argument'
      data: { [x: string]: CommandArgumentWithName<unknown> }
    }
  | {
      type: 'Edit argument'
      data: { arg: CommandArgumentWithName<unknown> }
    }
  | {
      type: 'Add commands'
      data: { commands: Command[] }
    }
  | {
      type: 'Remove commands'
      data: { commands: Command[] }
    }
  | { type: 'Submit argument'; data: { [x: string]: unknown } }
  | { type: 'Update argument draft'; data: { name: string; value: string } }
  | {
      type: 'xstate.done.actor.validateSingleArgument'
      output: { [x: string]: unknown }
    }
  | {
      type: 'xstate.done.actor.validateArguments'
      output: {
        command?: Command
        argumentsToSubmit: { [x: string]: unknown }
        reviewValidationError?: string
        reviewValidationDetails?: CommandReviewValidationDetails
      }
    }
  | {
      type: 'xstate.error.actor.validateArguments'
      error: { message: string; arg: CommandArgumentWithName<unknown> }
    }
  | {
      type: 'Find and select command'
      data: {
        name: string
        groupId: string
        argDefaultValues?: { [x: string]: unknown }
      }
    }
  | {
      type: 'Change current argument'
      data: { [x: string]: CommandArgumentWithName<unknown> }
    }

export const commandBarMachine = setup({
  types: {
    context: {} as CommandBarContext,
    input: {} as CommandBarInput,
    events: {} as CommandBarMachineEvent,
  },
  actions: {
    enqueueValidArgsToSubmit: assign({
      argumentDrafts: ({ context, event }) => {
        if (event.type !== 'xstate.done.actor.validateSingleArgument') {
          return context.argumentDrafts
        }
        const [argName] = Object.keys(event.output)
        const { [argName]: _, ...drafts } = context.argumentDrafts
        return drafts
      },
      argumentsToSubmit: ({ context, event }) => {
        if (event.type !== 'xstate.done.actor.validateSingleArgument') return {}
        const [argName, argData] = Object.entries(event.output)[0]
        const { currentArgument } = context
        if (!currentArgument) return {}
        return {
          ...context.argumentsToSubmit,
          [argName]: argData,
        }
      },
    }),
    'Execute command': ({ context, event }) => {
      const selectedCommand =
        event.type === 'xstate.done.actor.validateArguments'
          ? event.output.command
          : context.selectedCommand
      if (!selectedCommand) return
      if (
        (selectedCommand?.args && event.type === 'Submit command') ||
        event.type === 'xstate.done.actor.validateArguments'
      ) {
        const resolvedArgs = {} as { [x: string]: unknown }
        for (const [argName, argValue] of Object.entries(
          getCommandArgumentKclValuesOnly(event.output.argumentsToSubmit)
        )) {
          resolvedArgs[argName] =
            typeof argValue === 'function' ? argValue(context) : argValue
        }
        handleCommandSubmitResult(
          selectedCommand.name,
          runCommand(selectedCommand, resolvedArgs)
        )
      } else {
        handleCommandSubmitResult(
          selectedCommand.name,
          runCommand(selectedCommand, { context, event })
        )
      }
    },
    'Set review validation error': assign({
      reviewValidationError: ({ context, event }) => {
        const { selectedCommand } = context
        if (!selectedCommand) return undefined
        if (event.type !== 'xstate.done.actor.validateArguments') {
          return undefined
        }
        return event.output.reviewValidationError
      },
      reviewValidationDetails: ({ context, event }) => {
        const { selectedCommand } = context
        if (!selectedCommand) return undefined
        if (event.type !== 'xstate.done.actor.validateArguments') {
          return undefined
        }
        return event.output.reviewValidationDetails
      },
    }),
    'Clear selected command': assign({
      selectedCommand: undefined,
      argumentDrafts: {},
      programmaticSubmission: false,
      reviewValidationError: undefined,
      reviewValidationDetails: undefined,
    }),
    'Set current argument to first non-skippable': assign({
      currentArgument: ({ context, event }) => {
        const { selectedCommand } = context
        if (!(selectedCommand && selectedCommand.args)) return undefined
        const rejectedArg =
          'data' in event && 'arg' in event.data && event.data.arg

        // Find the first argument that is not to be skipped:
        // that is, the first argument that is not already in the argumentsToSubmit
        // or hidden, or that is not undefined, or that is not marked as "skippable".
        // TODO validate the type of the existing arguments
        const nonHiddenArgs = Object.entries(selectedCommand.args).filter(
          (a) =>
            a[1].hidden && typeof a[1].hidden === 'function'
              ? !a[1].hidden(context)
              : !a[1].hidden
        )
        let argIndex = 0
        let lastRequiredArg: CommandArgumentWithName<unknown> | undefined

        while (argIndex < nonHiddenArgs.length) {
          const [argName, argConfig] = nonHiddenArgs[argIndex]
          const argIsRequired =
            typeof argConfig.required === 'function'
              ? argConfig.required(context)
              : argConfig.required

          if (argIsRequired || argConfig.prepopulate) {
            lastRequiredArg = {
              ...argConfig,
              name: argName,
            }
          }

          const mustNotSkipArg =
            (argIsRequired ||
              argConfig.prepopulate ||
              argConfig.skip === false) &&
            (!context.argumentsToSubmit.hasOwnProperty(argName) ||
              context.argumentsToSubmit[argName] === undefined ||
              (rejectedArg &&
                typeof rejectedArg === 'object' &&
                'name' in rejectedArg &&
                rejectedArg.name === argName))

          if (mustNotSkipArg) {
            return {
              ...selectedCommand.args[argName],
              name: argName,
            }
          }

          const reachedEndOfArgs =
            argIndex + 1 === Object.keys(nonHiddenArgs).length
          if (reachedEndOfArgs) {
            if (lastRequiredArg) {
              return lastRequiredArg
            }

            // Default to the last argument that is not hidden
            return {
              ...selectedCommand.args[argName],
              name: argName,
            }
          }
          argIndex++
        }

        // TODO: use an XState service to continue onto review step
        // if all arguments are skippable and contain values.
        return undefined
      },
    }),
    'Clear current argument': assign({
      currentArgument: undefined,
    }),
    'Remove argument': assign({
      argumentDrafts: ({ context, event }) => {
        if (event.type !== 'Remove argument') return context.argumentDrafts
        const argToRemove = Object.values(event.data)[0]
        const { [argToRemove.name]: _, ...drafts } = context.argumentDrafts
        return drafts
      },
      argumentsToSubmit: ({ context, event }) => {
        if (event.type !== 'Remove argument') return context.argumentsToSubmit
        const argToRemove = Object.values(event.data)[0]
        // Extract all but the argument to remove and return it
        const { [argToRemove.name]: _, ...rest } = context.argumentsToSubmit
        return rest
      },
    }),
    'Set current argument': assign({
      currentArgument: ({ context, event }) => {
        if (event.type === 'Edit argument') {
          return event.data.arg
        }
        if (event.type === 'Change current argument') {
          return Object.values(event.data)[0]
        }
        return context.currentArgument
      },
    }),
    'Clear argument data': assign({
      selectedCommand: undefined,
      currentArgument: undefined,
      argumentsToSubmit: {},
      argumentDrafts: {},
      programmaticSubmission: false,
      reviewValidationError: undefined,
      reviewValidationDetails: undefined,
    }),
    'Set selected command': assign({
      selectedCommand: ({ context, event }) =>
        event.type === 'Select command'
          ? prepareSelectedCommand(event.data.command)
          : context.selectedCommand,
    }),
    'Find and select command': assign({
      selectedCommand: ({ context, event }) => {
        if (event.type !== 'Find and select command')
          return context.selectedCommand
        const found = context.commands.find(
          (cmd) =>
            cmd.name === event.data.name && cmd.groupId === event.data.groupId
        )

        return found ? prepareSelectedCommand(found) : context.selectedCommand
      },
    }),
    'Initialize arguments to submit': assign({
      argumentDrafts: {},
      argumentsToSubmit: ({ context, event }) => {
        if (
          event.type !== 'Select command' &&
          event.type !== 'Find and select command'
        ) {
          return {}
        }
        const command = context.selectedCommand
        const args: { [x: string]: unknown } = {
          ...(event.data.argDefaultValues ?? {}),
        }
        if (!command?.args) {
          return args
        }
        for (const [argName, arg] of Object.entries(command.args)) {
          if (argName in args) {
            continue
          }
          args[argName] =
            (arg.skip || arg.prepopulate) && 'defaultValue' in arg
              ? arg.defaultValue
              : undefined
        }
        return args
      },
    }),
    'Set arguments to submit': assign({
      argumentsToSubmit: ({ context, event }) => {
        if (
          event.type !== 'Submit command from dialog' &&
          event.type !== 'Submit command programmatically'
        ) {
          return context.argumentsToSubmit
        }
        return {
          ...context.argumentsToSubmit,
          ...event.data.argumentsToSubmit,
        }
      },
      programmaticSubmission: ({ event }) =>
        event.type === 'Submit command programmatically',
    }),
    'Clear programmatic submission': assign({
      programmaticSubmission: false,
    }),
    'Update argument draft': assign({
      argumentDrafts: ({ context, event }) => {
        assertEvent(event, 'Update argument draft')
        return {
          ...context.argumentDrafts,
          [event.data.name]: event.data.value,
        }
      },
      argumentsToSubmit: ({ context, event }) => {
        assertEvent(event, 'Update argument draft')
        const { [event.data.name]: _, ...args } = context.argumentsToSubmit
        return args
      },
    }),
    'Clear review validation error': assign({
      reviewValidationError: undefined,
      reviewValidationDetails: undefined,
    }),
    'Set argument validation error': assign({
      reviewValidationError: ({ event }) => {
        if (event.type !== 'xstate.error.actor.validateArguments') return
        const argName = event.error?.arg?.name
        return (
          event.error?.message ||
          (argName
            ? `Unable to validate "${argName}".`
            : 'Unable to validate command arguments.')
        )
      },
      reviewValidationDetails: undefined,
    }),
  },
  guards: {
    'Command needs review': ({ context }) =>
      // Edit flows are (for now) always considered to need review
      context.selectedCommand?.needsReview ||
      ('nodeToEdit' in context.argumentsToSubmit &&
        context.argumentsToSubmit.nodeToEdit !== undefined) ||
      false,
    'Command has no arguments': ({ context }) =>
      !context.selectedCommand?.args ||
      Object.keys(context.selectedCommand?.args).length === 0,
    'All arguments are skippable': ({ context }) => {
      return Object.values(context.selectedCommand!.args!).every(
        (argConfig) =>
          argConfig.skip ||
          (typeof argConfig.hidden === 'function'
            ? argConfig.hidden(context)
            : argConfig.hidden) ||
          (typeof argConfig.required === 'function'
            ? !argConfig.required(context)
            : !argConfig.required)
      )
    },
    'All required arguments provided': ({ context, event }) => {
      const { selectedCommand, argumentsToSubmit } = context
      if (!selectedCommand?.args) return false
      const prefilled =
        event.type === 'Select command' && event.data.submitIfComplete
      if (
        !prefilled &&
        (isDesktop() || selectedCommand.name !== 'add-kcl-file-to-project')
      )
        return false
      return Object.entries(selectedCommand.args).every(
        ([argName, argConfig]) => {
          if (
            typeof argConfig.hidden === 'function'
              ? argConfig.hidden(context)
              : argConfig.hidden
          )
            return true
          const isRequired =
            typeof argConfig.required === 'function'
              ? argConfig.required(context)
              : argConfig.required
          if (!isRequired) return true
          const value = argumentsToSubmit[argName]
          return value !== undefined && value !== null && value !== ''
        }
      )
    },
    'Has selected command': ({ context }) => !!context.selectedCommand,
    'Command uses dialog': ({ context }) =>
      isModelingDialogCommand(context.selectedCommand),
    'Has review validation error': ({ event }) =>
      event.type === 'xstate.done.actor.validateArguments' &&
      !!event.output.reviewValidationError,
  },
  actors: {
    'Validate argument': fromPromise(
      async ({
        input,
        signal,
      }: {
        input: {
          context: CommandBarContext | undefined
          event: CommandBarMachineEvent | undefined
        }
        signal: AbortSignal
      }) => {
        const { context, event } = input
        if (!context || event?.type !== 'Submit argument')
          return Promise.reject(new Error('Missing argument.'))
        const arg = context.currentArgument
        if (arg) {
          const result = await Effect.runPromise(
            Effect.either(checkInput(context, arg.name, arg, event.data)),
            { signal }
          )
          if (result._tag === 'Left') {
            toast.error(result.left.message)
            return Promise.reject(result.left)
          }
        }
        return event.data
      }
    ),
    'Validate all arguments': fromPromise(
      async ({
        input,
        signal,
      }: {
        input: CommandBarContext
        signal: AbortSignal
      }) => {
        const result = await Effect.runPromise(
          Effect.either(checkArguments(input)),
          { signal }
        )
        if (result._tag === 'Right') return result.right
        if (result.left.notify) toast.error(result.left.message)
        return Promise.reject(result.left)
      }
    ),
  },
}).createMachine({
  /** @xstate-layout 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 */
  context: ({ input }) => ({
    ...input,
    commands: input.commands || [],
    selectedCommand: undefined,
    currentArgument: undefined,
    selectionRanges: {
      otherSelections: [],
      codeBasedSelections: [],
    },
    argumentsToSubmit: {},
    argumentDrafts: {},
    programmaticSubmission: false,
    reviewValidationError: undefined,
    reviewValidationDetails: undefined,
  }),
  id: 'Command Bar',
  initial: 'Closed',
  states: {
    Closed: {
      on: {
        Open: {
          target: 'Selecting command',
        },
      },

      always: {
        target: 'Command selected',
        guard: 'Has selected command',
      },
    },

    'Selecting command': {
      on: {
        'Select command': {
          target: 'Command selected',
          actions: ['Set selected command', 'Initialize arguments to submit'],
        },
      },
    },

    'Command selected': {
      always: [
        {
          target: 'Closed',
          guard: 'Command has no arguments',
          actions: ['Execute command', 'Clear selected command'],
        },
        {
          target: 'Checking Arguments',
          guard: 'All arguments are skippable',
        },
        {
          target: 'Checking Arguments',
          guard: 'All required arguments provided',
        },
        {
          target: 'Gathering arguments',
          actions: ['Set current argument to first non-skippable'],
        },
      ],
    },

    'Gathering arguments': {
      states: {
        'Awaiting input': {
          on: {
            'Update argument draft': {
              actions: 'Update argument draft',
            },
            'Submit argument': {
              target: 'Validating',
            },
          },
        },

        Validating: {
          invoke: {
            src: 'Validate argument',
            id: 'validateSingleArgument',
            input: ({ event, context }) => {
              if (event.type !== 'Submit argument')
                return { event: undefined, context: undefined }
              return { event, context }
            },
            onDone: {
              target: '#Command Bar.Checking Arguments',
              actions: ['enqueueValidArgsToSubmit'],
            },
            onError: [
              {
                target: 'Awaiting input',
              },
            ],
          },
        },
      },

      initial: 'Awaiting input',

      on: {
        'Change current argument': {
          target: 'Gathering arguments',
          internal: true,
          actions: ['Set current argument'],
        },

        'Deselect command': {
          target: 'Selecting command',
          actions: [
            assign({
              selectedCommand: (_c, _e) => undefined,
            }),
          ],
        },
      },
    },

    Review: {
      entry: ['Clear current argument'],
      on: {
        'Submit command': {
          target: 'Closed',
          actions: ['Execute command', 'Clear selected command'],
        },

        'Add argument': {
          target: 'Gathering arguments',
          actions: ['Set current argument'],
        },

        'Remove argument': {
          target: 'Review',
          actions: ['Remove argument'],
        },

        'Edit argument': {
          target: 'Gathering arguments',
          actions: ['Set current argument'],
        },
      },
    },

    'Checking Arguments': {
      invoke: {
        src: 'Validate all arguments',
        id: 'validateArguments',
        input: ({ context }) => context,
        onDone: [
          {
            target: 'Review',
            guard: 'Command needs review',
            actions: ['Set review validation error'],
          },
          {
            target: 'Closed',
            actions: ['Execute command', 'Clear selected command'],
          },
        ],
        onError: [
          {
            target: 'Gathering arguments',
            actions: ['Set current argument to first non-skippable'],
          },
        ],
      },
    },
    'Checking Arguments for Dialog': {
      invoke: {
        src: 'Validate all arguments',
        id: 'validateArguments',
        input: ({ context }) => ({
          ...context,
          selectedCommand: context.argumentsToSubmit.nodeToEdit
            ? context.selectedCommand
            : dialogSubmissionCommand(
                context.selectedCommand,
                context.commands
              ),
        }),
        onDone: [
          {
            target: 'Gathering arguments',
            guard: 'Has review validation error',
            actions: [
              'Set review validation error',
              'Clear programmatic submission',
            ],
          },
          {
            target: 'Closed',
            actions: [
              'Execute command',
              'Clear selected command',
              'Clear programmatic submission',
            ],
          },
        ],
        onError: [
          {
            target: 'Gathering arguments',
            actions: [
              'Set argument validation error',
              'Clear programmatic submission',
            ],
          },
        ],
      },
    },
  },
  on: {
    Close: {
      target: '.Closed',
      actions: 'Clear selected command',
    },

    Clear: {
      target: '#Command Bar',
      reenter: false,
      actions: ['Clear argument data'],
    },

    'Find and select command': {
      target: '.Command selected',
      actions: ['Find and select command', 'Initialize arguments to submit'],
    },

    'Submit command from dialog': {
      guard: 'Command uses dialog',
      target: '.Checking Arguments for Dialog',
      actions: ['Set arguments to submit', 'Clear current argument'],
    },
    'Submit command programmatically': {
      guard: 'Command uses dialog',
      target: '.Checking Arguments for Dialog',
      actions: ['Set arguments to submit', 'Clear current argument'],
    },
    'Dialog draft changed': {
      guard: ({ context }) =>
        isModelingDialogCommand(context.selectedCommand) &&
        !context.programmaticSubmission,
      target: '.Gathering arguments',
      actions: ['Clear review validation error'],
    },
    'Add commands': {
      actions: [
        assign({
          commands: ({ context, event }) =>
            [...context.commands, ...event.data.commands].sort(sortCommands),
        }),
      ],
    },

    'Remove commands': {
      actions: [
        assign({
          commands: ({ context, event }) =>
            context.commands.filter(
              (c) =>
                !event.data.commands.some(
                  (c2) => c2.name === c.name && c2.groupId === c.groupId
                )
            ),
        }),
      ],
    },
  },
})

function sortCommands(a: Command, b: Command) {
  if (b.groupId === 'auth' && !(a.groupId === 'auth')) return -2
  if (a.groupId === 'auth' && !(b.groupId === 'auth')) return 2
  if (b.groupId === 'settings' && !(a.groupId === 'settings')) return -1
  if (a.groupId === 'settings' && !(b.groupId === 'settings')) return 1
  return a.name.localeCompare(b.name)
}
