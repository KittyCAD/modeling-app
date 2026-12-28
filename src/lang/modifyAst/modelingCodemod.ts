import type { ModelingEdit } from '@src/lang/modelingWorkflows'
import {
  prepareModelingCodemodAst,
  type ModelingCodemod,
  normalizeFocusPath,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
export {
  defineModelingCodemod,
  prepareModelingCodemodAst,
  type ModelingCodemod,
  type ModelingCodemodResult,
  type ModelingCodemodSuccess,
} from '@src/lang/modifyAst/modelingCodemodDefinition'
import type { Node } from '@rust/kcl-lib/bindings/Node'

import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import {
  mockExecAstAndReportErrors,
  updateModelingState,
} from '@src/lang/modelingWorkflows'
import { recast, type Program } from '@src/lang/wasm'
import type { CommandReviewValidationError } from '@src/lib/commandTypes'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { err, isErr } from '@src/lib/trap'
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

export async function runModelingCodemod<CommandArgs>({
  codemod,
  commandArgs,
  kclManager,
  wasmInstance,
  sourceSnapshot,
}: {
  codemod: ModelingCodemod<CommandArgs>
  commandArgs: CommandArgs
  kclManager: CodemodInteraction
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

  return await codemod.run({
    args: commandArgs,
    ast,
    model: kclManager,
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
          geometry: CodemodInteraction
          rustContext: RustContext
        }
      }
    }
  ): Promise<undefined | CommandReviewValidationError> => {
    if (!modelingActor) {
      return new Error('modelingMachine not found')
    }

    const {
      engineCommandManager,
      geometry: kclManager,
      rustContext,
    } = modelingActor.getSnapshot().context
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
      rustContext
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
          kclManager: CodemodInteraction
          rustContext: RustContext
          wasmInstance?: ModuleType
        }
      | undefined
  }) => {
    if (!input || !input.data) {
      return Promise.reject(new Error(NO_INPUT_PROVIDED_MESSAGE))
    }

    const codemodResult = await runModelingCodemod({
      codemod,
      commandArgs: input.data,
      kclManager: input.kclManager,
      wasmInstance: input.wasmInstance,
    })
    if (err(codemodResult)) {
      return Promise.reject(codemodResult)
    }

    await updateModelingState(
      codemodResult.modifiedAst,
      EXECUTION_TYPE_REAL,
      input.kclManager,
      {
        focusPath: normalizeFocusPath(codemod, codemodResult, input.data),
      }
    )
  }
}

export type CodemodInteraction = ModelingEdit &
  Pick<InteractionInputs, 'engineCommandManager'> &
  Pick<ModelingResults, 'artifactGraph' | 'ast' | 'fileSettings' | 'variables'>
