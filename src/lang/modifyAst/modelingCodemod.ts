import {
  prepareModelingCodemodAst,
  type ModelingCodemod,
  type ModelingCodemodSuccess,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
export {
  defineModelingCodemod,
  prepareModelingCodemodAst,
  type ModelingCodemod,
  type ModelingCodemodResult,
  type ModelingCodemodSuccess,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
import type { Node } from '@rust/kcl-lib/bindings/Node'

import type { KclManager } from '@src/lang/KclManager'
import {
  mockExecAstAndReportErrors,
  updateModelingState,
} from '@src/lang/modelingWorkflows'
import { recast, type PathToNode, type Program } from '@src/lang/wasm'
import type { CommandReviewValidationError } from '@src/lib/commandTypes'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { err, isErr } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

const NO_INPUT_PROVIDED_MESSAGE = 'No input provided'

const hasEngineConnection = (
  engineCommandManager: ConnectionManager
): true | Error => {
  return (
    engineCommandManager.connection?.connected ||
    new Error('No engine connection to send command')
  )
}

const normalizeFocusPath = <CommandArgs>(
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

export async function runModelingCodemod<CommandArgs>({
  codemod,
  commandArgs,
  kclManager,
  wasmInstance,
  sourceSnapshot,
}: {
  codemod: ModelingCodemod<CommandArgs>
  commandArgs: CommandArgs
  kclManager: KclManager
  wasmInstance?: ModuleType
  sourceSnapshot?: {
    ast: Node<Program>
    code: string
  }
}) {
  const resolvedWasmInstance =
    wasmInstance ?? (await kclManager.wasmInstancePromise)
  const ast = prepareModelingCodemodAst({
    codemod,
    commandArgs,
    source: sourceSnapshot ?? { ast: kclManager.ast, code: kclManager.code },
    experimentalFeaturesAllowed:
      kclManager.fileSettings.experimentalFeatures?.type === 'Allow',
    wasmInstance: resolvedWasmInstance,
  })
  if (err(ast)) return ast

  return codemod.run({
    args: commandArgs,
    ast,
    kclManager,
    wasmInstance: resolvedWasmInstance,
  })
}

export function createModelingCodemodReviewValidation<CommandArgs>(
  codemod: ModelingCodemod<CommandArgs>
) {
  return async (
    context: {
      argumentsToSubmit: Record<string, unknown>
      wasmInstancePromise: Promise<ModuleType>
    },
    modelingActor?: {
      getSnapshot: () => {
        context: {
          engineCommandManager: ConnectionManager
          kclManager: KclManager
          rustContext: RustContext
        }
      }
    }
  ): Promise<undefined | CommandReviewValidationError> => {
    if (!modelingActor) {
      return new Error('modelingMachine not found')
    }

    const { engineCommandManager, kclManager, rustContext } =
      modelingActor.getSnapshot().context
    const hasConnectionRes = hasEngineConnection(engineCommandManager)
    if (err(hasConnectionRes)) {
      return hasConnectionRes
    }

    const wasmInstance = await context.wasmInstancePromise
    const sourceSnapshot = {
      ast: kclManager.ast,
      code: kclManager.code,
    }
    const codemodResult = await runModelingCodemod({
      codemod,
      commandArgs: context.argumentsToSubmit as CommandArgs,
      kclManager,
      wasmInstance,
      sourceSnapshot,
    })
    if (err(codemodResult)) {
      return codemodResult
    }

    const execRes = await mockExecAstAndReportErrors(
      codemodResult.modifiedAst,
      rustContext,
      { deferLiveTopology: true }
    )
    if (isErr(execRes)) {
      const proposedCode = recast(codemodResult.modifiedAst, wasmInstance)
      if (isErr(proposedCode)) {
        return execRes
      }

      return Object.assign(new Error(execRes.message, { cause: execRes }), {
        reviewDetails: {
          type: 'codemod' as const,
          currentCode: sourceSnapshot.code,
          proposedCode,
        },
      })
    }
  }
}

export function createModelingCodemodActor<CommandArgs>(
  codemod: ModelingCodemod<CommandArgs>
) {
  return async ({
    input,
  }: {
    input:
      | {
          data: CommandArgs | undefined
          kclManager: KclManager
          rustContext: RustContext
          wasmInstance?: ModuleType
        }
      | undefined
  }) => {
    if (!input || !input.data) {
      return Promise.reject(new Error(NO_INPUT_PROVIDED_MESSAGE))
    }

    const { kclManager } = input
    const wasmInstance =
      input.wasmInstance ?? (await kclManager.wasmInstancePromise)
    const sourceSnapshot = { code: kclManager.code, ast: kclManager.ast }
    const path = kclManager.path
    const session = kclManager.engineCommandManager.engineSessionId
    const generation = kclManager.engineSceneGenerationSignal.peek()
    const checkCurrent = () => {
      if (
        kclManager.code !== sourceSnapshot.code ||
        kclManager.path !== path ||
        kclManager.engineCommandManager.engineSessionId !== session ||
        kclManager.engineSceneGenerationSignal.peek() !== generation
      ) {
        return new Error(
          'The model changed while preparing the operation. Try again.'
        )
      }
    }
    const codemodResult = await runModelingCodemod({
      codemod,
      commandArgs: input.data,
      kclManager,
      wasmInstance,
      sourceSnapshot,
    })
    const staleSource = checkCurrent()
    if (staleSource) return Promise.reject(staleSource)
    if (err(codemodResult)) {
      return Promise.reject(codemodResult)
    }

    await updateModelingState(
      codemodResult.modifiedAst,
      EXECUTION_TYPE_REAL,
      input.kclManager,
      {
        focusPath: normalizeFocusPath(codemod, codemodResult, input.data),
        checkCurrent,
      }
    )
  }
}
