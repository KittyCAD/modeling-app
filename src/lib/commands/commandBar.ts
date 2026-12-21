import { runCommand } from '@src/lib/commands/operation'
import {
  batch,
  signal,
  computed,
  type ReadonlySignal,
} from '@preact/signals-core'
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
  isModelingDialogCommand,
} from '@src/lib/commandUtils'
import { isDesktop } from '@src/lib/isDesktop'
import { isErr } from '@src/lib/trap'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import toast from 'react-hot-toast'
function prepareSelectedCommand(command: Command): Command | undefined {
  return command.prepare ? command.prepare() : command
}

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
export type CommandBarContext = Omit<CommandBarInput, 'commands'> & {
  selectedCommand?: Command
  currentArgument?: CommandArgument<unknown> & { name: string }
  argumentsToSubmit: { [x: string]: unknown }
  argumentDrafts: Record<string, string | undefined>
  reviewValidationError?: string
  reviewValidationDetails?: CommandReviewValidationDetails
}

export type CommandBarEvent =
  | { type: 'Open' }
  | { type: 'Close' }
  | { type: 'Clear' }
  | {
      type: 'Select command'
      data: {
        command: Command
        submitIfComplete?: boolean
        argDefaultValues?: { [x: string]: unknown }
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

function sortCommands(a: Command, b: Command) {
  if (b.groupId === 'auth' && !(a.groupId === 'auth')) return -2
  if (a.groupId === 'auth' && !(b.groupId === 'auth')) return 2
  if (b.groupId === 'settings' && !(a.groupId === 'settings')) return -1
  if (a.groupId === 'settings' && !(b.groupId === 'settings')) return 1
  return a.name.localeCompare(b.name)
}

export type CommandPhase =
  | 'Closed'
  | 'Selecting command'
  | 'Gathering arguments'
  | 'Validating'
  | 'Checking Arguments'
  | 'Checking Arguments for Dialog'
  | 'Review'

/** Each opening owns one draft, including any failed attempts at validation. */
export type CommandDialog = {
  readonly key: number
  readonly context: ReadonlySignal<CommandBarContext>
  readonly checking: ReadonlySignal<boolean>
  changed: () => void
  submit: (values: Record<string, unknown>) => void
  close: () => void
}

export type CommandBar = {
  readonly context: ReadonlySignal<CommandBarContext>
  readonly phase: ReadonlySignal<CommandPhase>
  readonly dialog: ReadonlySignal<CommandDialog | undefined>
  readonly selectedCommand: ReadonlySignal<Command | undefined>
  readonly commands: ReadonlySignal<Command[]>
  send: (event: CommandBarEvent) => void
  dispose: () => void
}
function firstArgument(context: CommandBarContext) {
  const args = context.selectedCommand?.args ?? {}
  let required: CommandArgumentWithName<unknown> | undefined
  let last: CommandArgumentWithName<unknown> | undefined
  for (const [name, arg] of Object.entries(args)) {
    if (typeof arg.hidden === 'function' ? arg.hidden(context) : arg.hidden)
      continue
    last = { ...arg, name }
    const needed =
      (typeof arg.required === 'function'
        ? arg.required(context)
        : arg.required) || arg.prepopulate
    if (needed) required = last
    if (
      (needed || arg.skip === false) &&
      context.argumentsToSubmit[name] === undefined
    )
      return last
  }
  return required ?? last
}
function skippable(context: CommandBarContext) {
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
}
function supplied(context: CommandBarContext, prefilled = false) {
  const { selectedCommand, argumentsToSubmit } = context
  if (
    (!prefilled &&
      (isDesktop() || selectedCommand?.name !== 'add-kcl-file-to-project')) ||
    !selectedCommand?.args
  )
    return false
  return Object.entries(selectedCommand.args).every(([argName, argConfig]) => {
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
  })
}
async function validateArgument(
  context: CommandBarContext,
  data: Record<string, unknown>
) {
  const argName = context.currentArgument?.name
  const selectedCommand = context?.selectedCommand
  const machineContext = selectedCommand?.target?.peek()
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
    return argConfig.validation({ context, data, machineContext })
  }
  return true
}
async function validateArguments(input: CommandBarContext) {
  for (const [argName, argConfig] of Object.entries(
    input.selectedCommand!.args!
  )) {
    let arg = input.argumentsToSubmit[argName]
    let argValue = typeof arg === 'function' ? arg(input) : arg

    try {
      // Recheck supplied values when editing another argument. Missing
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
          machineContext: input.selectedCommand?.target?.peek(),
        })
        if (result !== true) {
          const message =
            typeof result === 'string'
              ? result
              : `Unable to validate ${argName}.`

          return Promise.reject({
            message,
            notify: true,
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
                argConfig.target?.peek(),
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
            ? argConfig.options(input, argConfig.target?.peek())
            : argConfig.options
        ).some((o) => {
          // Objects are only equal by reference in JavaScript, so we compare stringified values.
          // GOTCHA: this means that JS class instances will behave badly as option arg values I believe.
          if (typeof o.value === 'object' && typeof argValue === 'object') {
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
        (argConfig.inputType !== 'boolean' && argConfig.inputType !== 'options'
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
          machineContext: argConfig.target?.peek(),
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
      console.error('Error validating argument', input, e)
      return Promise.reject(e)
    }
  }

  let reviewValidationError: string | undefined
  let reviewValidationDetails: CommandReviewValidationDetails | undefined
  const command = input.selectedCommand
  if (command?.needsReview && command.reviewValidation) {
    try {
      const result = await command.reviewValidation(input)
      if (isErr(result)) {
        reviewValidationError = result.message
        reviewValidationDetails = result.reviewDetails
      }
    } catch (error) {
      console.error('Error validating command for review', command.name, error)
      reviewValidationError = `Unable to validate ${command.name}. Check your selection and inputs, then try again.`
    }
  }

  return {
    argumentsToSubmit: input.argumentsToSubmit,
    reviewValidationError,
    reviewValidationDetails,
  }
}

/** Registration can change during a command. Only interaction changes retire
 * pending validation, so a focus change cannot retarget an open dialog. */
export function createCommandBar(input: CommandBarInput): CommandBar {
  const empty = () => ({
    selectedCommand: undefined,
    currentArgument: undefined,
    argumentsToSubmit: {},
    argumentDrafts: {},
    reviewValidationError: undefined,
    reviewValidationDetails: undefined,
  })
  const { commands: initialCommands, ...services } = input
  const commands = signal(initialCommands)
  const context = signal<CommandBarContext>({ ...services, ...empty() })
  const phase = signal<CommandPhase>('Closed')
  const opening = signal(0)
  let revision = 0
  let disposed = false
  function patch(values: Partial<CommandBarContext>) {
    context.value = { ...context.peek(), ...values }
  }
  function move(next: CommandPhase, values: Partial<CommandBarContext> = {}) {
    revision++
    phase.value = next
    patch(values)
    return revision
  }
  function execute(event: CommandBarEvent, values?: Record<string, unknown>) {
    const current = context.peek()
    const command = current.selectedCommand
    move('Closed', empty())
    if (!command) return
    const args: Record<string, unknown> = {}
    if (values) {
      for (const [name, value] of Object.entries(
        getCommandArgumentKclValuesOnly(values)
      )) {
        args[name] = typeof value === 'function' ? value(current) : value
      }
    }
    handleCommandSubmitResult(
      command.name,
      runCommand(command, values ? args : { context: current, event })
    )
  }
  function check(event: CommandBarEvent, dialog = false) {
    const ticket = move(
      dialog ? 'Checking Arguments for Dialog' : 'Checking Arguments',
      dialog ? { currentArgument: undefined } : {}
    )
    const current = context.peek()
    void validateArguments(current)
      .then(
        (result) =>
          batch(() => {
            if (ticket !== revision) return
            if (
              dialog
                ? !!result.reviewValidationError
                : current.selectedCommand?.needsReview ||
                  current.argumentsToSubmit.nodeToEdit !== undefined
            ) {
              move(dialog ? 'Gathering arguments' : 'Review', {
                ...result,
                currentArgument: undefined,
              })
            } else execute(event, result.argumentsToSubmit)
          }),
        (error) =>
          batch(() => {
            if (ticket !== revision) return
            if (error?.notify) toast.error(error.message)
            move(
              'Gathering arguments',
              dialog
                ? {
                    reviewValidationError:
                      error?.message || 'Unable to validate command arguments.',
                    reviewValidationDetails: undefined,
                  }
                : { currentArgument: firstArgument(current) }
            )
          })
      )
      .catch(reportRejection)
  }
  function dispatch(event: CommandBarEvent) {
    const current = context.peek()
    const step = phase.peek()
    const gathering = step === 'Gathering arguments' || step === 'Validating'
    switch (event.type) {
      case 'Add commands':
        commands.value = [...commands.peek(), ...event.data.commands].sort(
          sortCommands
        )
        return
      case 'Remove commands':
        commands.value = commands
          .peek()
          .filter(
            (c) =>
              !event.data.commands.some(
                (other) => other.name === c.name && other.groupId === c.groupId
              )
          )
        return
      case 'Open':
        if (step === 'Closed') move('Selecting command')
        return
      case 'Clear':
      case 'Close':
        move('Closed', empty())
        return
      case 'Deselect command':
        if (gathering) move('Selecting command', empty())
        return
      case 'Select command':
      case 'Find and select command': {
        if (event.type === 'Select command' && step !== 'Selecting command')
          return
        const candidate =
          event.type === 'Select command'
            ? event.data.command
            : commands
                .peek()
                .find(
                  (c) =>
                    c.name === event.data.name &&
                    c.groupId === event.data.groupId
                )
        if (!candidate) return
        const command = prepareSelectedCommand(candidate)
        if (!command) return
        opening.value = opening.peek() + 1
        const args: Record<string, unknown> = { ...event.data.argDefaultValues }
        for (const [name, arg] of Object.entries(command.args ?? {})) {
          if (!(name in args))
            args[name] =
              (arg.skip || arg.prepopulate) && 'defaultValue' in arg
                ? arg.defaultValue
                : undefined
        }
        patch({ ...empty(), selectedCommand: command, argumentsToSubmit: args })
        if (!command.args || !Object.keys(command.args).length)
          return execute(event)
        if (
          skippable(context.peek()) ||
          supplied(
            context.peek(),
            event.type === 'Select command' && event.data.submitIfComplete
          )
        )
          return check(event)
        move('Gathering arguments', {
          currentArgument: firstArgument(context.peek()),
        })
        return
      }
      case 'Submit command from dialog':
        if (
          isModelingDialogCommand(current.selectedCommand) &&
          step !== 'Checking Arguments for Dialog'
        ) {
          patch({
            argumentsToSubmit: {
              ...current.argumentsToSubmit,
              ...event.data.argumentsToSubmit,
            },
          })
          check(event, true)
        }
        return
      case 'Dialog draft changed':
        if (isModelingDialogCommand(current.selectedCommand))
          move('Gathering arguments', {
            reviewValidationError: undefined,
            reviewValidationDetails: undefined,
          })
        return
      case 'Change current argument':
        if (gathering)
          move('Gathering arguments', {
            currentArgument: Object.values(event.data)[0],
          })
        return
      case 'Update argument draft': {
        if (!gathering) return
        const { name, value } = event.data
        const { [name]: _, ...argumentsToSubmit } = current.argumentsToSubmit
        move('Gathering arguments', {
          argumentsToSubmit,
          argumentDrafts: { ...current.argumentDrafts, [name]: value },
        })
        return
      }
      case 'Submit argument': {
        if (step !== 'Gathering arguments') return
        const ticket = move('Validating')
        void validateArgument(current, event.data)
          .then(
            (result) =>
              batch(() => {
                if (ticket !== revision) return
                if (result !== true) {
                  toast.error(
                    typeof result === 'string'
                      ? result
                      : 'Unable to validate ' +
                          current.currentArgument?.name +
                          '.'
                  )
                  move('Gathering arguments')
                  return
                }
                const [name] = Object.keys(event.data)
                const { [name]: _, ...argumentDrafts } = current.argumentDrafts
                patch({
                  argumentDrafts,
                  argumentsToSubmit: {
                    ...current.argumentsToSubmit,
                    ...event.data,
                  },
                })
                check(event)
              }),
            () => {
              if (ticket === revision) batch(() => move('Gathering arguments'))
            }
          )
          .catch(reportRejection)
        return
      }
      case 'Submit command':
        if (step === 'Review') execute(event, event.output.argumentsToSubmit)
        return
      case 'Add argument':
      case 'Edit argument':
        if (step === 'Review')
          move('Gathering arguments', {
            currentArgument:
              event.type === 'Add argument'
                ? event.data.argument
                : event.data.arg,
          })
        return
      case 'Remove argument': {
        if (step !== 'Review') return
        const { name } = Object.values(event.data)[0]
        const { [name]: _, ...argumentsToSubmit } = current.argumentsToSubmit
        const { [name]: _draft, ...argumentDrafts } = current.argumentDrafts
        patch({ argumentsToSubmit, argumentDrafts })
        return
      }
    }
  }
  const selectedCommand = computed(() => context.value.selectedCommand)
  const dialog = computed<CommandDialog | undefined>(() => {
    if (!isModelingDialogCommand(selectedCommand.value)) return
    const key = opening.value
    function send(event: CommandBarEvent) {
      if (!disposed && key === opening.peek() && selectedCommand.peek())
        batch(() => dispatch(event))
    }
    return {
      key,
      context,
      checking: computed(() => phase.value === 'Checking Arguments for Dialog'),
      changed: () => send({ type: 'Dialog draft changed' }),
      close: () => send({ type: 'Close' }),
      submit: (argumentsToSubmit) =>
        send({
          type: 'Submit command from dialog',
          data: { argumentsToSubmit },
        }),
    }
  })
  return {
    context,
    phase,
    dialog,
    commands,
    selectedCommand,
    send(event) {
      if (!disposed) batch(() => dispatch(event))
    },
    dispose() {
      disposed = true
      batch(() => {
        commands.value = []
        move('Closed', empty())
      })
    },
  }
}
