import { deferOperation } from '@src/lib/commands/operation'
import type {
  Actor,
  AnyStateMachine,
  ContextFrom,
  EventFrom,
  StateFrom,
} from 'xstate'

import type {
  Command,
  CommandArgument,
  CommandArgumentConfig,
  CommandConfig,
  StateMachineCommandSetConfig,
  StateMachineCommandSetSchema,
} from '@src/lib/commandTypes'
import { isDesktop } from '@src/lib/isDesktop'
import { IS_STAGING_OR_DEBUG } from '@src/lib/appVersion'

interface CreateMachineCommandProps<
  T extends AnyStateMachine,
  S extends StateMachineCommandSetSchema<T>,
> {
  type: EventFrom<T>['type']
  groupId: T['id']
  state: StateFrom<T>
  send: Function
  actor: Actor<T>
  commandBarConfig?: StateMachineCommandSetConfig<T, S>
  getDefaultDescription?: (type: EventFrom<T>['type']) => string | undefined
  defaultScopes: Command['scopes']
  onCancel?: () => void
  forceDisable?: boolean
  showExperimentalCommands?: boolean
}

// Creates a command with subcommands, ready for use in the CommandBar component,
// from a more terse Command Bar Meta definition.
export function createMachineCommand<
  T extends AnyStateMachine,
  S extends StateMachineCommandSetSchema<T>,
>({
  groupId,
  type,
  state,
  send,
  actor,
  commandBarConfig,
  getDefaultDescription,
  defaultScopes,
  onCancel,
  forceDisable = false,
  showExperimentalCommands = false,
}: CreateMachineCommandProps<T, S>):
  | Command<T, typeof type, S[typeof type]>
  | Command<T, typeof type, S[typeof type]>[]
  | null {
  const commandConfig = commandBarConfig && commandBarConfig[type]

  // There may be no command config for this event type,
  // or the command may be inactive or hidden,
  // or there may be multiple commands to create.
  if (!commandConfig) {
    return null
  } else if (commandConfig instanceof Array) {
    return commandConfig
      .map((config) => {
        const recursiveCommandBarConfig: Partial<
          StateMachineCommandSetConfig<T, S>
        > = {
          [type]: config,
        }
        return createMachineCommand({
          groupId,
          type,
          state,
          send,
          actor,
          commandBarConfig: recursiveCommandBarConfig,
          getDefaultDescription,
          defaultScopes,
          onCancel,
          forceDisable,
          showExperimentalCommands,
        })
      })
      .filter((c) => c !== null) as Command<T, typeof type, S[typeof type]>[]
  }

  if (commandConfig.available?.(state.context) === false) return null

  // Hide commands based on platform or development status by returning `null`
  // so the consumer can filter them out
  if ('hide' in commandConfig) {
    const { hide } = commandConfig
    if (hide === 'both') return null
    else if (hide === 'desktop' && isDesktop()) return null
    else if (hide === 'web' && !isDesktop()) return null
  } else if ('status' in commandConfig) {
    const { status } = commandConfig
    if (status === 'inactive') return null
    if (status === 'development' && !IS_STAGING_OR_DEBUG) return null
    if (status === 'experimental' && !showExperimentalCommands) return null
  }

  const icon = ('icon' in commandConfig && commandConfig.icon) || undefined

  const command: Command<T, typeof type, S[typeof type]> = {
    name: type,
    groupId,
    icon,
    submitLabel: commandConfig.submitLabel,
    examples: commandConfig.examples,
    previewArgument: commandConfig.previewArgument,
    description: commandConfig.description ?? getDefaultDescription?.(type),
    scopes: commandConfig.scopes ?? defaultScopes,
    needsReview: commandConfig.needsReview || false,
    machineActor: actor,
    operation: deferOperation((data?: S[typeof type]) => {
      if (data !== undefined && data !== null) {
        return send({ type, data })
      } else {
        return send({ type })
      }
    }),
    disabled: forceDisable,
    forceCommandBar: commandConfig.forceCommandBar,
  }

  if (commandConfig.args) {
    const newArgs = buildCommandArguments(
      state,
      commandConfig.args,
      actor,
      showExperimentalCommands
    )

    command.args = newArgs
  }

  if (onCancel) {
    command.onCancel = onCancel
  }

  if ('displayName' in commandConfig) {
    command.displayName = commandConfig.displayName
  }
  if ('reviewMessage' in commandConfig) {
    command.reviewMessage = commandConfig.reviewMessage
  }
  if ('reviewValidation' in commandConfig) {
    command.reviewValidation = commandConfig.reviewValidation
  }
  if ('status' in commandConfig) {
    command.status = commandConfig.status
  }

  return command
}

// Takes the args from a CommandConfig and creates
// a finalized CommandArgument object for each one,
// bundled together into the args for a Command.
function buildCommandArguments<
  T extends AnyStateMachine,
  S extends StateMachineCommandSetSchema<T>,
  CommandName extends EventFrom<T>['type'] = EventFrom<T>['type'],
>(
  state: StateFrom<T>,
  args: CommandConfig<T, CommandName, S>['args'],
  machineActor: Actor<T>,
  showExperimentalCommands: boolean
): NonNullable<Command<T, CommandName, S>['args']> {
  const newArgs = {} as NonNullable<Command<T, CommandName, S>['args']>

  for (const arg in args) {
    const argConfig = args[arg] as CommandArgumentConfig<S[typeof arg], T>
    if (argConfig.available?.(state.context) === false) continue
    const newArg = buildCommandArgument(
      argConfig,
      state.context,
      machineActor,
      showExperimentalCommands
    )
    newArgs[arg] = newArg
  }

  return newArgs
}

export function buildCommandArgument<
  T extends AnyStateMachine,
  O extends StateMachineCommandSetSchema<T> = StateMachineCommandSetSchema<T>,
>(
  arg: CommandArgumentConfig<O, T>,
  context: ContextFrom<T>,
  machineActor: Actor<T>,
  showExperimentalCommands = false
): CommandArgument<O, T> & { inputType: typeof arg.inputType } {
  // GOTCHA: modelingCommandConfig is not a 1:1 mapping to this baseCommandArgument
  // You need to manually add key/value pairs here.
  const hidden =
    arg.status === 'experimental' && !showExperimentalCommands
      ? true
      : arg.hidden
  const required =
    arg.status === 'experimental' && !showExperimentalCommands
      ? false
      : arg.required
  const baseCommandArgument = {
    renderer: arg.renderer,
    displayName: arg.displayName,
    description: arg.description,
    documentation: arg.documentation,
    status: arg.status,
    statusMessage: arg.statusMessage,
    required,
    prepopulate: arg.prepopulate,
    hidden,
    skip: arg.skip,
    machineActor,
    valueSummary: arg.valueSummary,
    dialog: arg.dialog,
  } satisfies Omit<CommandArgument<O, T>, 'inputType'>

  if (arg.inputType === 'options') {
    return {
      inputType: arg.inputType,
      ...baseCommandArgument,
      defaultValue: arg.defaultValueFromContext
        ? arg.defaultValueFromContext(context)
        : arg.defaultValue,
      options: arg.optionsFromContext
        ? arg.optionsFromContext(context)
        : arg.options,
    } satisfies CommandArgument<O, T> & { inputType: 'options' }
  } else if (arg.inputType === 'selection') {
    return {
      inputType: arg.inputType,
      ...baseCommandArgument,
      multiple: arg.multiple,
      selectionTypes: arg.selectionTypes,
      allowCodeReferences: arg.allowCodeReferences,
      validation: arg.validation,
      clearSelectionFirst: arg.clearSelectionFirst,
      selectionFilter: arg.selectionFilter,
    } satisfies CommandArgument<O, T> & { inputType: 'selection' }
  } else if (arg.inputType === 'kcl') {
    return {
      inputType: arg.inputType,
      allowArrays: arg.allowArrays,
      allowStringArrays: arg.allowStringArrays,
      allowUncalculated: arg.allowUncalculated,
      inputToKclValue: arg.inputToKclValue,
      kclValueToInput: arg.kclValueToInput,
      createVariable: arg.createVariable,
      variableName: arg.variableName,
      defaultValue: arg.defaultValue,
      ...baseCommandArgument,
    } satisfies CommandArgument<O, T> & { inputType: 'kcl' }
  } else if (arg.inputType === 'camera') {
    return { inputType: arg.inputType, ...baseCommandArgument }
  } else if (arg.inputType === 'vector3d') {
    return {
      inputType: arg.inputType,
      defaultValue: arg.defaultValue,
      validation: arg.validation,
      ...baseCommandArgument,
    } satisfies CommandArgument<O, T> & { inputType: 'vector3d' }
  } else if (arg.inputType === 'vector2d') {
    return {
      inputType: arg.inputType,
      defaultValue: arg.defaultValue,
      validation: arg.validation,
      ...baseCommandArgument,
    } satisfies CommandArgument<O, T> & { inputType: 'vector2d' }
  } else if (
    arg.inputType === 'string' ||
    arg.inputType === 'color' ||
    arg.inputType === 'tagDeclarator'
  ) {
    const defaultValueFromContext =
      'defaultValueFromContext' in arg ? arg.defaultValueFromContext : undefined

    return {
      inputType: arg.inputType,
      defaultValue: defaultValueFromContext
        ? (_cmdContext, machineContext) =>
            defaultValueFromContext(machineContext ?? context)
        : arg.defaultValue,
      validation: arg.validation,
      ...baseCommandArgument,
    } satisfies CommandArgument<O, T> & {
      inputType: 'string' | 'color' | 'tagDeclarator'
    }
  } else if (arg.inputType === 'text') {
    return {
      inputType: arg.inputType,
      defaultValue: arg.defaultValueFromContext
        ? arg.defaultValueFromContext(context)
        : arg.defaultValue,
      validation: arg.validation,
      ...baseCommandArgument,
    } satisfies CommandArgument<O, T> & { inputType: 'text' }
  } else {
    return {
      inputType: arg.inputType,
      defaultValue: arg.defaultValueFromContext
        ? arg.defaultValueFromContext(context)
        : arg.defaultValue,
      ...baseCommandArgument,
    }
  }
}
