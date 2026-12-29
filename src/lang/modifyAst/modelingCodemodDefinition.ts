import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { KclExpressionRuntime } from '@src/lib/kclHelpers'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import { isArray } from '@src/lib/utils'
import { setExperimentalFeatures } from '@src/lang/modifyAst/settings'
import type {
  ArtifactGraph,
  VariableMap,
  PathToNode,
  Program,
} from '@src/lang/wasm'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
/** Facts from one execution and the engine queries needed for annotation placement. */
export interface CodemodModel {
  readonly code: string
  readonly artifactGraph: ArtifactGraph
  readonly variables: VariableMap
  readonly fileSettings: KclSettingsAnnotation
  readonly engineCommandManager: Pick<ConnectionManager, 'sendSceneCommand'>
  readonly rustContext: KclExpressionRuntime
}

type ModelingCodemodRunContext<CommandArgs> = {
  args: CommandArgs
  ast: Node<Program>
  model: CodemodModel
  wasmInstance: ModuleType
}

export type ModelingCodemodSuccess = {
  modifiedAst: Node<Program>
  pathToNode: PathToNode | PathToNode[]
}

export type ModelingCodemodResult = ModelingCodemodSuccess | Error

type MaybePromise<T> = T | Promise<T>

export type ModelingCodemod<CommandArgs> = {
  run: (
    context: ModelingCodemodRunContext<CommandArgs>
  ) => MaybePromise<ModelingCodemodResult>
  enableExperimentalFeatures?: boolean | ((commandArgs: CommandArgs) => boolean)
  focusPath?:
    | false
    | ((
        result: ModelingCodemodSuccess,
        commandArgs: CommandArgs
      ) => PathToNode[] | undefined)
}

export const defineModelingCodemod = <CommandArgs>(
  codemod: ModelingCodemod<CommandArgs>
) => codemod

const shouldEnableExperimentalFeatures = <CommandArgs>(
  codemod: Pick<ModelingCodemod<CommandArgs>, 'enableExperimentalFeatures'>,
  commandArgs: CommandArgs
) =>
  typeof codemod.enableExperimentalFeatures === 'function'
    ? codemod.enableExperimentalFeatures(commandArgs)
    : Boolean(codemod.enableExperimentalFeatures)

/** Apply the command’s experimental feature opt-in before the transform. */
export function prepareModelingCodemodAst<Args>({
  codemod,
  commandArgs,
  source,
  experimentalFeaturesAllowed,
  wasmInstance,
}: {
  codemod: Pick<ModelingCodemod<Args>, 'enableExperimentalFeatures'>
  commandArgs: Args
  source: { ast: Node<Program>; code: string }
  experimentalFeaturesAllowed: boolean
  wasmInstance: ModuleType
}): Node<Program> | Error {
  return shouldEnableExperimentalFeatures(codemod, commandArgs) &&
    !experimentalFeaturesAllowed
    ? setExperimentalFeatures(source.code, { type: 'Allow' }, wasmInstance)
    : source.ast
}

export const normalizeFocusPath = <CommandArgs>(
  codemod: ModelingCodemod<CommandArgs>,
  result: ModelingCodemodSuccess,
  commandArgs: CommandArgs
): PathToNode[] | undefined => {
  if (codemod.focusPath === false) {
    return undefined
  }

  if (typeof codemod.focusPath === 'function') {
    return codemod.focusPath(result, commandArgs)
  }

  return isArray(result.pathToNode[0]?.[0])
    ? (result.pathToNode as PathToNode[])
    : [result.pathToNode as PathToNode]
}
