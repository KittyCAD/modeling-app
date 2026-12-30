import type { ModelingEdit } from '@src/lang/modelingWorkflows'
import {
  prepareModelingCodemodAst,
  type ModelingCodemod,
  type CodemodModel,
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
import {
  EXECUTION_TYPE_REAL,
  NO_INPUT_PROVIDED_MESSAGE,
} from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { err, isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { MockExecution } from '@src/lang/executeAstMock'

export async function runModelingCodemod<CommandArgs>({
  codemod,
  commandArgs,
  kclManager,
  wasmInstance,
  sourceSnapshot,
}: {
  codemod: ModelingCodemod<CommandArgs>
  commandArgs: CommandArgs
  kclManager: CodemodModel & { readonly ast: Node<Program> }
  wasmInstance: ModuleType
  sourceSnapshot?: {
    ast: Node<Program>
    code: string
  }
}) {
  const ast = prepareModelingCodemodAst({
    codemod,
    commandArgs,
    source: sourceSnapshot ?? { ast: kclManager.ast, code: kclManager.code },
    experimentalFeaturesAllowed:
      kclManager.fileSettings.experimentalFeatures?.type === 'Allow',
    wasmInstance,
  })
  if (err(ast)) return ast

  return await codemod.run({
    args: commandArgs,
    ast,
    model: kclManager,
    wasmInstance,
  })
}

// Review can inspect the program and query geometry. Only submission needs
// the editor, selection controller and execution callbacks.
export interface CodemodPreview extends CodemodModel {
  readonly ast: Node<Program>
  readonly connected: boolean
  readonly rustContext: CodemodModel['rustContext'] & MockExecution
}

export function createModelingCodemodReviewValidation<CommandArgs>(
  codemod: ModelingCodemod<CommandArgs>
) {
  return async (
    context: {
      argumentsToSubmit: Record<string, unknown>
      wasmInstancePromise: Promise<ModuleType>
    },
    readModel?: () => CodemodPreview
  ): Promise<undefined | CommandReviewValidationError> => {
    if (!readModel) {
      return new Error('Missing modeling inputs')
    }

    const wasmInstance = await context.wasmInstancePromise
    const model = readModel()
    if (!model.connected)
      return new Error('No engine connection to send command')

    const codemodResult = await runModelingCodemod({
      codemod,
      commandArgs: context.argumentsToSubmit as CommandArgs,
      kclManager: model,
      wasmInstance,
    })
    if (err(codemodResult)) {
      return codemodResult
    }

    const execRes = await mockExecAstAndReportErrors(
      codemodResult.modifiedAst,
      model.rustContext
    )
    if (isErr(execRes)) {
      const proposedCode = recast(codemodResult.modifiedAst, wasmInstance)
      if (isErr(proposedCode)) {
        return execRes
      }

      return Object.assign(new Error(execRes.message, { cause: execRes }), {
        reviewDetails: {
          type: 'codemod' as const,
          currentCode: model.code,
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
      wasmInstance:
        input.wasmInstance ?? (await input.kclManager.wasmInstancePromise),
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
