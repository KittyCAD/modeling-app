import { runCommand } from '@src/lib/commands/operation'
import type { MachineManager } from '@src/lib/MachineManager'
import type {
  Command,
  CommandArgument,
  CommandArgumentWithName,
  CommandReviewValidationDetails,
  KclCommandValue,
} from '@src/lib/commandTypes'
import {
  getCommandArgumentKclValuesOnly,
  isCommandSubmitPromise,
  dialogSubmissionCommand,
  isModelingDialogCommand,
} from '@src/lib/commandUtils'
import { isDesktop } from '@src/lib/isDesktop'
import { isErr } from '@src/lib/trap'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { UserFeaturesService } from '@src/machines/userFeaturesMachine'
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
  machineManager: MachineManager
}
export type CommandBarContext = CommandBarInput & {
  selectedCommand?: Command
  currentArgument?: CommandArgument<unknown> & { name: string }
  argumentsToSubmit: { [x: string]: unknown }
  argumentDrafts: Record<string, string | undefined>
  programmaticSubmission: boolean
  reviewValidationError?: string
  reviewValidationDetails?: CommandReviewValidationDetails
  machineManager: MachineManager
  userFeatures?: UserFeaturesService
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
  | { type: 'Set userFeatures'; data: UserFeaturesService }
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
    'Set userFeatures': assign({
      userFeatures: ({ event }) => {
        assertEvent(event, 'Set userFeatures')
        return event.data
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
      ({
        input,
      }: {
        input: {
          context: CommandBarContext | undefined
          event: CommandBarMachineEvent | undefined
        }
      }) => {
        return new Promise((resolve, reject) => {
          if (!input || input?.event?.type !== 'Submit argument') {
            toast.error(`Unable to validate, wrong event type.`)
            return reject(`Unable to validate, wrong event type`)
          }

          const context = input?.context

          if (!context) {
            toast.error(`Unable to validate, wrong argument.`)
            return reject(`Unable to validate, wrong argument`)
          }

          const data = input.event.data
          const argName = context.currentArgument?.name
          const selectedCommand = context?.selectedCommand
          const machineContext =
            selectedCommand?.machineActor?.getSnapshot().context
          const args = selectedCommand?.args
          const argConfig = args && argName ? args[argName] : undefined
          // Only do a validation check if the argument, selectedCommand, and the validation function are defined
          if (
            context.currentArgument &&
            context.selectedCommand &&
            (argConfig?.inputType === 'selection' ||
              argConfig?.inputType === 'string' ||
              argConfig?.inputType === 'text' ||
              argConfig?.inputType === 'options') &&
            argConfig?.validation
          ) {
            argConfig
              .validation({ context, data, machineContext })
              .then((result) => {
                if (typeof result === 'boolean' && result === true) {
                  return resolve(data)
                } else {
                  // validation failed
                  if (typeof result === 'string') {
                    // The result of the validation is the error message
                    toast.error(result)
                    return reject(
                      `unable to validate ${argName}, Message: ${result}`
                    )
                  } else {
                    // Default message if there is not a custom one sent
                    toast.error(`Unable to validate ${argName}.`)
                    return reject(`unable to validate ${argName}}`)
                  }
                }
              })
              .catch(() => {
                return reject(`unable to validate ${argName}}`)
              })
          } else {
            // Missing several requirements for validate argument, just bypass
            return resolve(data)
          }
        })
      }
    ),
    'Validate all arguments': fromPromise(
      async ({ input }: { input: CommandBarContext }) => {
        for (const [argName, argConfig] of Object.entries(
          input.selectedCommand!.args!
        )) {
          let arg = input.argumentsToSubmit[argName]
          let argValue = typeof arg === 'function' ? arg(input) : arg

          try {
            // Recheck prefilled values, including options with custom validators. Missing
            // values are handled below as input steps, without an error toast.
            if (
              !isModelingDialogCommand(input.selectedCommand) &&
              (argConfig.inputType === 'text' ||
                argConfig.inputType === 'string' ||
                argConfig.inputType === 'options' ||
                argConfig.inputType === 'number' ||
                argConfig.inputType === 'color') &&
              argConfig.validation &&
              argValue !== undefined
            ) {
              const result = await argConfig.validation({
                data: { [argName]: argValue },
                context: input,
                machineContext:
                  input.selectedCommand?.machineActor?.getSnapshot().context,
              })
              if (result !== true) {
                const message =
                  typeof result === 'string'
                    ? result
                    : `Unable to validate ${argName}.`
                toast.error(message)
                return Promise.reject({
                  message,
                  arg: { ...argConfig, name: argName },
                })
              }
            }
            const isRequired =
              typeof argConfig.required === 'function'
                ? argConfig.required(input)
                : argConfig.required

            const resolvedDefaultValue =
              'defaultValue' in argConfig
                ? typeof argConfig.defaultValue === 'function'
                  ? argConfig.defaultValue(
                      input,
                      argConfig.machineActor?.getSnapshot().context,
                      await input.wasmInstancePromise
                    )
                  : argConfig.defaultValue
                : undefined

            const hasMismatchedDefaultValueType =
              isRequired &&
              resolvedDefaultValue !== undefined &&
              typeof argValue !== typeof resolvedDefaultValue &&
              !(
                argConfig.inputType === 'kcl' ||
                argConfig.inputType === 'vector3d' ||
                argConfig.inputType === 'vector2d' ||
                argConfig.skip
              )
            const hasInvalidKclValue =
              argConfig.inputType === 'kcl' &&
              isRequired &&
              !(argValue as Partial<KclCommandValue> | undefined)?.valueAst
            const hasInvalidOptionsValue =
              isRequired &&
              'options' in argConfig &&
              !(
                typeof argConfig.options === 'function'
                  ? argConfig.options(
                      input,
                      argConfig.machineActor?.getSnapshot().context
                    )
                  : argConfig.options
              ).some((o) => {
                // Objects are only equal by reference in JavaScript, so we compare stringified values.
                // GOTCHA: this means that JS class instances will behave badly as option arg values I believe.
                if (
                  typeof o.value === 'object' &&
                  typeof argValue === 'object'
                ) {
                  return JSON.stringify(o.value) === JSON.stringify(argValue)
                } else {
                  return o.value === argValue
                }
              })

            if (
              hasMismatchedDefaultValueType ||
              hasInvalidKclValue ||
              hasInvalidOptionsValue
            ) {
              return Promise.reject({
                message: 'Argument payload is of the wrong type',
                arg: {
                  ...argConfig,
                  name: argName,
                },
              })
            }

            if (
              (argConfig.inputType !== 'boolean' &&
              argConfig.inputType !== 'options'
                ? !argValue
                : argValue === undefined) &&
              isRequired &&
              !(
                argConfig.inputType === 'text' &&
                argConfig.allowEmpty &&
                argValue === ''
              )
            ) {
              return Promise.reject({
                message: 'Argument payload is falsy but is required',
                arg: {
                  ...argConfig,
                  name: argName,
                },
              })
            }
            if (
              isModelingDialogCommand(input.selectedCommand) &&
              'validation' in argConfig &&
              argConfig.validation &&
              argValue !== undefined
            ) {
              const result = await argConfig.validation({
                context: input,
                data: argValue,
                machineContext: argConfig.machineActor?.getSnapshot().context,
              })
              if (result !== true) {
                return Promise.reject(
                  Object.assign(
                    new Error(
                      typeof result === 'string'
                        ? result
                        : `Unable to validate "${argName}".`
                    ),
                    { arg: { ...argConfig, name: argName } }
                  )
                )
              }
            }
          } catch (e) {
            console.error('Error validating argument', context, e)
            return Promise.reject(e)
          }
        }

        let reviewValidationError: string | undefined
        let reviewValidationDetails: CommandReviewValidationDetails | undefined
        const command = input.selectedCommand
        if (command?.needsReview && command.reviewValidation) {
          try {
            const result = await command.reviewValidation(
              input,
              command.machineActor
            )
            if (isErr(result)) {
              reviewValidationError = result.message
              reviewValidationDetails = result.reviewDetails
            }
          } catch (error) {
            console.error(
              'Error validating command for review',
              command.name,
              error
            )
            reviewValidationError = `Unable to validate ${command.name}. Check your selection and inputs, then try again.`
          }
        }

        return {
          command,
          argumentsToSubmit: input.argumentsToSubmit,
          reviewValidationError,
          reviewValidationDetails,
        }
      }
    ),
  },
}).createMachine({
  /** @xstate-layout N4IgpgJg5mDOIC5QGED2BbdBDAdhABAEJYBOAxMgDaqxgDaADALqKgAONAlgC6eo6sQAD0QBaAIwB2AHTiAHAE45AZjkAmdcoaSArCoA0IAJ6JxDOdJ2SF4gCySHaqZIa2Avm8NpMuAsXJUYKSMLEggHLA8fAJhIgiiOgBssokKTpJqiXK2OsqJaoYm8eJqytKJ9hqq+eJW2h5eGNh4RKRkAGKcLb74tJRgAMbc+ANNviGCEVH8gnEKubK5ympVrrlyhabm0rZ5CtYM4hVq83ININ7NfqTSVDSQZADybGA4E2FTvDOxiGoMDNJMjo9H9lLYGDpKpsEModOJpA5XOIwakwcidOdLj1-LdqLQIGQAIIQAijHx4WDvdhcL4xUBxURqSTw3LzfYKZSSOQZWzQ5S1crMuTAiElRKuTFjFo4u74sgAJTA6FQADcwCMpRBKcxJjTorMxEzkhouftuXCGGpIdCpADmZJxfzJLY5Cp5pLydcSLj7gSqeE9d96Yh+TppKoXfkGKdlHloUyFIDUvMXBzbFl3J4LprWt6AMpgfpDLpQDWesgFovDMlXf2ffU-BBZZKuczWWylRRwvlM6Q2LIMZQ2QdHZQeq65245vqDbgPOuBunCEP88MqPQchwVNLKaHptTSYUuRI6f4npyJcfYm5Ylozobz8ShamRWkGhBmeTSQeJX+JXQ6H88jQnCMiugoELCpypQKJeWa3l6U6er0hazvOajPgGr4NsGH6WhYsHOkycglLCEJ7iclgaIosKSLGGgKFe0o3AA4lg3AABZgCQJb4KQUAAK7oK83CwBQHG4DAIwCSQJAiXxJCCcJODcAu2FBsuH55GGJ7irYHYqHpGzGKYWiWB2nK2Kcv6wWO8E5jibGcdxvH8UJIliQAInAqFDGWtY6h8i7vlkZREbYZg6JuwEmQgfxhnkHbiHYJ7yHYTGIU5XE8TgpZucponSISADuWBRLl+BdGwAncBWAkAEboDwClKSJanTEucS1Bk36DicDCpOYLoKHu-x9tGuhgoozKpBlk5ZS5FX5R50gAGpYJQnAQOxJZkBA-BgNIXQqqgADWh0qhtW3sWAeYlv0hKKe5KntW+YRFGi5RyOKDrZEaUW8pppTguGuwDRFEO-nNjnsdlrlPQVsBrVd228LlZDcSQqDemwlDsQAZtj6DSJdm2o7d91gI9rUvYFL4dYIH0RV9P0Zv9CiA3EwMAmCWgVHYKVwY0yE4oqKqcGAxV1Y1zU1uMdNYQzjbMpYcgQlFxFq66u6xXRALbkyg7-Bz0bQzcYsS1LxIEMttOYfWGldYcCWwQmNiRrU0Jq2GRxJCbHZqC6ahm96FuSwqSqquqtuqQrDudVs4iJhUyZtn9qjQokYKHjk6hSLsZhciH0hh1LACiEDNTHr04ZpJT6bIEXxcKp50YDRT-mGrrJbUgFDp3xfIFxAynbx1PPaJe0HUdOAnedJMozd4+IzXjuIJCLIQqUWjJS4MVFBByS7BzyJq38WTB-ZIs3sPo8VcvHlTzgh3HWdF2L3OD8qZST66upCdxUTLBJOUUHB6GFPpSQXt1CWEGpaOiv4EyD1vmPBGj9MbY2kLjAmRMF5kyXmg7+q8AFJwbjkXQEVsj5FyO3RAiQjjfi5CReYPck7iA8FmHAqAIBwEEAhXMf8la4VEMsWwgJuTTXNGYK0tC4rwkDvsAaSQ-qlAhIPPEkBBFvWEVycoFQhywUHGaHWH04Q7FUNBdc+x2FXwnDiSss5eJyzwFo2ucQIplBWHrcEVhuoFFirCeEuxsj8mWEOFYmZhZ2JvNOXyc4ICuLXggaxCJwG70AiUHQfIzHBKHGYDMJFhTFwWjlPKhDRKJJIRFGQcIFBsiOIHJw8ZIQ7CUGrY+9g9AnmKbDRaZSaaFRKmVNGpYqo1Uqe+FKYZan1PyElbJYjrB6C5CUJQ9DL5ROvN6Ep8MBlI3WvgkZEzGzyAbnkZK-wjan38UzeEzZtBswdADYupdjm4XoTIOwuwHB5HyGkYyRRdBBLosCIE6ZvpnFsVs24KD77lPgEFf+kzxRH32EyFYlpOzQjAZYV2ehTkfI4W4IAA */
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
    'Set userFeatures': {
      actions: 'Set userFeatures',
    },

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
