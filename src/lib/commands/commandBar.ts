import { Effect } from 'effect'
import { checkArguments, checkInput } from '@src/lib/commands/arguments'
import {
  runOperation,
  type PreparedOperation,
} from '@src/lib/commands/operation'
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
} from '@src/lib/commandTypes'
import {
  getCommandArgumentKclValuesOnly,
  isModelingDialogCommand,
} from '@src/lib/commandUtils'
import { isDesktop } from '@src/lib/isDesktop'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import toast from 'react-hot-toast'
function prepareSelectedCommand(command: Command): Command | undefined {
  return command.prepare ? command.prepare() : command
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
function resolveValues(
  context: CommandBarContext,
  values: Record<string, unknown>
) {
  const args: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(
    getCommandArgumentKclValuesOnly(values)
  )) {
    args[name] = typeof value === 'function' ? value(context) : value
  }
  return args
}

/** Only command interaction changes retire pending work. Registration updates
 * and focus changes leave the current draft and its prepared operation alone. */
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
  let pending: AbortController | undefined
  let prepared: PreparedOperation | undefined
  let disposed = false
  function patch(values: Partial<CommandBarContext>) {
    context.value = { ...context.peek(), ...values }
  }
  function move(next: CommandPhase, values: Partial<CommandBarContext> = {}) {
    pending?.abort()
    pending = undefined
    prepared = undefined
    phase.value = next
    patch(values)
  }

  // A new draft interrupts the old fiber. Promise-based validators can still
  // settle later, so only the active run may publish a result.
  function runCheck<A, E extends Error>(
    task: Effect.Effect<A, E>,
    success: (value: A) => void,
    failure: (error: E | Error) => void
  ) {
    const controller = new AbortController()
    pending = controller
    function finish(publish: () => void) {
      if (pending !== controller) return
      pending = undefined
      batch(publish)
    }
    void Effect.runPromise(Effect.either(task), controller)
      .then(
        (result) =>
          finish(() =>
            result._tag === 'Left'
              ? failure(result.left)
              : success(result.right)
          ),
        (cause) =>
          finish(() =>
            failure(new Error('Unable to validate command.', { cause }))
          )
      )
      .catch(reportRejection)
  }

  function execute(task: PreparedOperation) {
    const command = context.peek().selectedCommand
    if (!command) return
    move('Closed', empty())
    void runOperation(task)
      .then((result) => {
        if (result instanceof Error) toast.error(result.message)
      })
      .catch((error: unknown) => {
        reportRejection(error)
        toast.error(`Failed to execute command: ${command.name}`)
      })
  }

  function check(dialog = false) {
    move(
      dialog ? 'Checking Arguments for Dialog' : 'Checking Arguments',
      dialog ? { currentArgument: undefined } : {}
    )
    const current = context.peek()
    const command = current.selectedCommand
    if (!command) return
    const task = Effect.gen(function* () {
      const result = yield* checkArguments(current)
      if (result.reviewValidationError) return { result, execution: undefined }
      const execution = yield* command.operation.prepare(
        resolveValues(current, result.argumentsToSubmit)
      )
      return { result, execution }
    })
    runCheck(
      task,
      ({ result, execution }) => {
        if (
          dialog
            ? !!result.reviewValidationError
            : command.needsReview ||
              current.argumentsToSubmit.nodeToEdit !== undefined
        ) {
          move(dialog ? 'Gathering arguments' : 'Review', {
            ...result,
            currentArgument: undefined,
          })
          prepared = execution
        } else if (execution) execute(execution)
      },
      (error) => {
        if (!dialog && (!('notify' in error) || error.notify))
          toast.error(error.message)
        const argument = firstArgument(current)
        if (!dialog && !argument) {
          move('Closed', empty())
          return
        }
        move(
          'Gathering arguments',
          dialog
            ? {
                reviewValidationError: error.message,
                reviewValidationDetails: undefined,
              }
            : { currentArgument: argument }
        )
      }
    )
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
        if (!command.args || !Object.keys(command.args).length) {
          if (command.needsReview) return check()
          // Start while the palette still owns its launch target.
          return execute(Effect.flatten(command.operation.prepare(args)))
        }
        if (
          skippable(context.peek()) ||
          supplied(
            context.peek(),
            event.type === 'Select command' && event.data.submitIfComplete
          )
        )
          return check()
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
          check(true)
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
        move('Validating')
        const arg = current.currentArgument
        const validate =
          arg &&
          ['selection', 'string', 'text', 'options'].includes(arg.inputType)
            ? checkInput(current, arg.name, arg, event.data)
            : Effect.void
        runCheck(
          validate,
          () => {
            const [name] = Object.keys(event.data)
            const { [name]: _, ...argumentDrafts } = current.argumentDrafts
            patch({
              argumentDrafts,
              argumentsToSubmit: {
                ...current.argumentsToSubmit,
                ...event.data,
              },
            })
            check()
          },
          (error) => {
            toast.error(error.message)
            move('Gathering arguments')
          }
        )
        return
      }
      case 'Submit command':
        if (step === 'Review' && prepared) execute(prepared)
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
        check()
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
