import type { Operation } from '@src/lib/commands/operation'
import type { KclExpressionInputContext } from '@src/components/CommandBar/CommandKclInput'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EntityType } from '@kittycad/lib'
import type { ReactNode, RefObject } from 'react'
import type {
  Actor,
  ActorRefFrom,
  AnyStateMachine,
  ContextFrom,
  EventFrom,
} from 'xstate'

import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import type { Node } from '@rust/kcl-lib/bindings/Node'

import type { CustomIconName } from '@src/components/CustomIcon'
import type { Artifact } from '@src/lang/std/artifactGraph'
import type {
  Expr,
  Name,
  SourceRange,
  VariableDeclaration,
} from '@src/lang/wasm'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type {
  CommandBarContext,
  commandBarMachine,
} from '@src/machines/commandBarMachine'

type Icon = CustomIconName
const _TARGETS = ['both', 'web', 'desktop'] as const
type TARGET = typeof _TARGETS
const _INPUT_TYPES = [
  'options',
  'string',
  'text',
  'kcl',
  'selection',
  'boolean',
  'vector3d',
  'camera',
] as const
type INPUT_TYPE = typeof _INPUT_TYPES
export interface KclExpression {
  valueAst: Expr
  valueText: string
  valueCalculated: string
}
export interface KclExpressionWithVariable extends KclExpression {
  variableName: string
  variableDeclarationAst: Node<VariableDeclaration>
  variableIdentifierAst: Node<Name>
  insertIndex: number
}
export type KclCommandValue = KclExpression | KclExpressionWithVariable
export type KclExpressionSettings = {
  kclVersion: KclVersion
  experimentalFeatures?: WarningLevel
}
export type CommandInputType = INPUT_TYPE[number]
export type CommandInputValidationState = {
  canSubmit: boolean
  isChecking: boolean
  message?: string
}
type CommandStatus =
  | 'active'
  | 'development'
  | 'inactive'
  | 'experimental'
  | 'deprecated'
type CommandArgumentStatus = Extract<
  CommandStatus,
  'experimental' | 'deprecated'
>
type CommandArgumentRequired<C> =
  | boolean
  | ((
      commandBarContext: { argumentsToSubmit: Record<string, unknown> }, // Should be the commandbarMachine's context, but it creates a circular dependency
      machineContext?: C
    ) => boolean)
type CommandArgumentStatusAndRequired<C> =
  | {
      status?: Extract<CommandStatus, 'experimental'>
      required: false
    }
  | {
      status?: Extract<CommandStatus, 'deprecated'> | undefined
      required: CommandArgumentRequired<C>
    }
export type CommandSelectionType =
  | Artifact['type']
  | 'pathRegion'
  | 'primitiveFace'
  | 'primitiveEdge'
  | 'enginePrimitiveFace'
  | 'enginePrimitiveEdge'
  | 'engineRegion'
export type FileFilter = {
  name: string
  extensions: string[]
}
export type FiltersConfig = FileFilter[]

export type CommandScopes = readonly [string, ...string[]]

export type StateMachineCommandSetSchema<T extends AnyStateMachine> = Partial<{
  [EventType in EventFrom<T>['type']]: Record<string, any>
}>

/**
 * A configuration object for a set of commands tied to a state machine.
 * Each event type can have one or more commands associated with it.
 * @param T The state machine type.
 * @param Schema The schema for the command set, defined by the developer.
 */
export type StateMachineCommandSetConfig<
  T extends AnyStateMachine,
  Schema extends StateMachineCommandSetSchema<T>,
> = Partial<{
  [EventType in EventFrom<T>['type']]:
    | CommandConfig<T, EventFrom<T>['type'], Schema[EventType]>
    | CommandConfig<T, EventFrom<T>['type'], Schema[EventType]>[]
}>

export type CommandReviewValidationDetails = {
  type: 'codemod'
  currentCode: string
  proposedCode: string
}

export type CommandReviewValidationError = Error & {
  reviewDetails?: CommandReviewValidationDetails
}

export type Command<
  T extends AnyStateMachine = AnyStateMachine,
  CommandName extends EventFrom<T>['type'] = EventFrom<T>['type'],
  CommandSchema extends
    StateMachineCommandSetSchema<T>[CommandName] = StateMachineCommandSetSchema<T>[CommandName],
> = {
  id?: string
  name: CommandName
  groupId: T['id']
  needsReview: boolean
  reviewMessage?:
    | ReactNode
    | ((commandBarContext: CommandBarContext) => ReactNode)
  reviewValidation?: (
    context: CommandBarContext,
    machineActor?: ActorRefFrom<T>
  ) => Promise<undefined | CommandReviewValidationError>
  machineActor?: Actor<T>
  /** Capture an invocation target before opening command arguments. */
  prepare?: () => Command | undefined
  /** Place this invocation's argument and review panels next to its launcher. */
  commandBarAnchor?: RefObject<HTMLElement | null>
  operation: Operation<CommandSchema | undefined>
  onCancel?: () => void
  args?: {
    [ArgName in keyof CommandSchema]: CommandArgument<CommandSchema[ArgName], T>
  }
  displayName?: string
  description?: string
  icon?: Icon
  hide?: TARGET[number]
  hideFromSearch?: boolean
  /** Hide this fallback command ID when this command is visible and enabled. */
  replacesInSearch?: string
  /** App contexts where the command palette and keymap may expose this command. */
  scopes: CommandScopes
  disabled?: boolean
  /** Keep unsupported modeling flows in the command bar instead of a dialog. */
  forceCommandBar?: boolean
  /** Resolved from the command group and forceCommandBar. */
  useModelingDialog?: boolean
  status?: CommandStatus
}

export type CommandConfig<
  T extends AnyStateMachine = AnyStateMachine,
  CommandName extends EventFrom<T>['type'] = EventFrom<T>['type'],
  CommandSchema extends
    StateMachineCommandSetSchema<T>[CommandName] = StateMachineCommandSetSchema<T>[CommandName],
> = Omit<
  Command<T, CommandName, CommandSchema>,
  | 'name'
  | 'groupId'
  | 'operation'
  | 'onCancel'
  | 'args'
  | 'needsReview'
  | 'scopes'
  | 'useModelingDialog'
> & {
  /** Whether to offer this command in the current machine context. */
  available?: (context: ContextFrom<T>) => boolean
  needsReview?: boolean
  status?: CommandStatus
  scopes?: CommandScopes
  args?: {
    [ArgName in keyof CommandSchema]: CommandArgumentConfig<
      CommandSchema[ArgName],
      ContextFrom<T>
    >
  }
}

export type CommandArgumentConfig<
  OutputType,
  C = ContextFrom<AnyStateMachine>,
> = {
  /** Whether to offer this argument in the current machine context. */
  available?: (context: C) => boolean
  displayName?: string
  description?: string
  /** Reference documentation shown on demand, separate from command-bar hints. */
  documentation?: string
  status?: CommandArgumentStatus
  statusMessage?: string
  required: CommandArgumentRequired<C>
  /** If `true`, arg is used as passed-through data, never for user input */
  hidden?:
    | boolean
    | ((
        commandBarContext: { argumentsToSubmit: Record<string, unknown> }, // Should be the commandbarMachine's context, but it creates a circular dependency
        machineContext?: C
      ) => boolean)
  skip?: boolean
  /** If `true`, this argument will be automatically prepopulated with default value, but may still be cleared */
  prepopulate?: boolean
  /** Collapse this field under Advanced; its value is still submitted. */
  dialog?: { advanced?: boolean }
  /** For showing a summary display of the current value, such as in
   *  the command bar's header
   */
  valueSummary?: (value: OutputType) => string
} & (
  | {
      inputType: 'options'
      options:
        | ReadonlyArray<CommandArgumentOption<OutputType>>
        | ((
            commandBarContext: {
              argumentsToSubmit: Record<string, unknown>
              machineManager?: MachineManager
            }, // Should be the commandbarMachine's context, but it creates a circular dependency
            machineContext?: C
          ) => ReadonlyArray<CommandArgumentOption<OutputType>>)
      optionsFromContext?: (
        context: C
      ) => ReadonlyArray<CommandArgumentOption<OutputType>>
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => OutputType)
      defaultValueFromContext?: (context: C) => OutputType
    }
  | {
      inputType: 'selection'
      selectionTypes: CommandSelectionType[]
      /** Accept non-empty code selections for codemod resolution. */
      allowCodeReferences?: boolean
      clearSelectionFirst?: boolean
      selectionFilter?: EntityType[]
      multiple: boolean
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: C
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'kcl'
      allowArrays?: boolean
      allowStringArrays?: boolean
      allowUncalculated?: boolean
      inputToKclValue?: (value: string) => string
      kclValueToInput?: (value: string) => string
      createVariable?: 'byDefault' | 'force' | 'disallow'
      variableName?:
        | string
        | ((
            commandBarContext: { argumentsToSubmit: Record<string, unknown> },
            machineContext?: C
          ) => string)
      defaultValue?:
        | string
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => string)
    }
  | {
      inputType: 'string' | 'color' | 'tagDeclarator'
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => OutputType)
      defaultValueFromContext?: (context: C) => OutputType
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: C
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'camera'
    }
  | {
      inputType: 'text'
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: C
      }) => Promise<boolean | string>
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => OutputType)
      defaultValueFromContext?: (context: C) => OutputType
    }
  | {
      inputType: 'boolean'
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => OutputType)
      defaultValueFromContext?: (context: C) => OutputType
    }
  | {
      inputType: 'number'
      min?: number
      integer?: boolean
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => OutputType)
      defaultValueFromContext?: (context: C) => OutputType
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: C
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'vector3d'
      defaultValue?:
        | string
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => string)
      defaultValueFromContext?: (context: C) => OutputType
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: C
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'vector2d'
      defaultValue?:
        | string
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: C,
            wasmInstance?: ModuleType
          ) => string)
      defaultValueFromContext?: (context: C) => OutputType
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: C
      }) => Promise<boolean | string>
    }
) &
  CommandArgumentStatusAndRequired<C>

// A scene can own the expression input even while focus is in another pane.
export interface CommandExpressionContext {
  model: KclExpressionInputContext
  selectionRanges: Selections
}

export type CommandArgument<
  OutputType,
  T extends AnyStateMachine = AnyStateMachine,
> = {
  displayName?: string
  description?: string
  /** Reference documentation shown on demand, separate from command-bar hints. */
  documentation?: string
  status?: CommandArgumentStatus
  statusMessage?: string
  required:
    | boolean
    | ((
        commandBarContext: { argumentsToSubmit: Record<string, unknown> }, // Should be the commandbarMachine's context, but it creates a circular dependency
        machineContext?: ContextFrom<T>
      ) => boolean)
  /** If `true`, arg is used as passed-through data, never for user input */
  hidden?:
    | boolean
    | ((
        commandBarContext: { argumentsToSubmit: Record<string, unknown> }, // Should be the commandbarMachine's context, but it creates a circular dependency
        machineContext?: ContextFrom<T>
      ) => boolean)
  /** If `true`, this argument will be automatically prepopulated with default value, but may still be cleared */
  prepopulate?: boolean
  /** Collapse this field under Advanced; its value is still submitted. */
  dialog?: { advanced?: boolean }
  skip?: boolean
  machineActor?: Actor<T>
  /** For showing a summary display of the current value, such as in
   *  the command bar's header
   */
  valueSummary?: (value: OutputType, wasmInstance?: ModuleType) => string
} & (
  | {
      inputType: Extract<CommandInputType, 'options'>
      options:
        | ReadonlyArray<CommandArgumentOption<OutputType>>
        | ((
            commandBarContext: {
              argumentsToSubmit: Record<string, unknown>
            }, // Should be the commandbarMachine's context, but it creates a circular dependency
            machineContext?: ContextFrom<T>
          ) => ReadonlyArray<CommandArgumentOption<OutputType>>)
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => OutputType)
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'selection'
      selectionTypes: CommandSelectionType[]
      allowCodeReferences?: boolean
      clearSelectionFirst?: boolean
      selectionFilter?: EntityType[]
      multiple: boolean
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
    }
  | {
      expressionContext?: () => CommandExpressionContext
      inputType: 'kcl'
      /** Resolve available variables at this source location instead of the current selection. */
      completionSourceRange?: SourceRange
      /** Suggest number, boolean and string names without showing potentially shadowed values. */
      suggestScalarNames?: boolean
      /** Parse using the file settings and leave evaluation to the model render. */
      parseOnly?: KclExpressionSettings
      allowArrays?: boolean
      allowStringArrays?: boolean
      allowUncalculated?: boolean
      inputToKclValue?: (value: string) => string
      kclValueToInput?: (value: string) => string
      createVariable?: 'byDefault' | 'force' | 'disallow'
      variableName?:
        | string
        | ((
            commandBarContext: { argumentsToSubmit: Record<string, unknown> },
            machineContext?: ContextFrom<T>
          ) => string)
      defaultValue?:
        | string
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => string)
    }
  | {
      inputType: 'string' | 'color' | 'tagDeclarator'
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => OutputType)
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'path'
      hideInputLabel?: boolean
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => OutputType)
      filters: FiltersConfig
      picker?: 'project'
    }
  | {
      inputType: 'camera'
    }
  | {
      inputType: 'text'
      allowEmpty?: boolean
      hideInputLabel?: boolean
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => OutputType)
    }
  | {
      inputType: 'boolean'
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => OutputType)
    }
  | {
      inputType: 'number'
      defaultValue?:
        | OutputType
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => OutputType)
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'vector3d'
      defaultValue?:
        | string
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => string)
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
    }
  | {
      inputType: 'vector2d'
      defaultValue?:
        | string
        | ((
            commandBarContext: ContextFrom<typeof commandBarMachine>,
            machineContext?: ContextFrom<T>,
            wasmInstance?: ModuleType
          ) => string)
      validation?: (props: {
        data: any
        context: CommandBarContext
        machineContext?: ContextFrom<T>
      }) => Promise<boolean | string>
    }
)

export type CommandArgumentWithName<
  OutputType,
  T extends AnyStateMachine = AnyStateMachine,
> = CommandArgument<OutputType, T> & {
  name: string
}

export type CommandArgumentOption<A> = {
  readonly name: string
  readonly description?: string
  readonly isCurrent?: boolean
  readonly disabled?: boolean
  readonly value: A
}
