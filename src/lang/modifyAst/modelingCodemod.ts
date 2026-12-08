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
import {
  parse,
  recast,
  resultIsOk,
  type PathToNode,
  type Program,
} from '@src/lang/wasm'
import { isCodeTheSame } from '@src/lib/codeEditor'
import type { CommandReviewValidationError } from '@src/lib/commandTypes'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { err, isErr } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { isolateHistory } from '@codemirror/commands'
import toast from 'react-hot-toast'

const NO_INPUT_PROVIDED_MESSAGE = 'No input provided'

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

  return await codemod.run({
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
    if (
      !engineCommandManager.connection?.connected &&
      !engineCommandManager.localSceneDisconnected.peek()
    ) {
      return new Error('No engine connection to send command')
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
  codemod: ModelingCodemod<CommandArgs>,
  canSubmitOffline?: (args: CommandArgs) => boolean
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
    const { code, path } = kclManager
    if (kclManager.hasPendingOnlineExecution) {
      return Promise.reject(
        new Error(
          'Render the pending KCL changes before applying a modeling command.'
        )
      )
    }
    const localSceneDisconnected =
      kclManager.engineCommandManager.localSceneDisconnected.peek()
    const supportsOfflineSubmit = canSubmitOffline?.(input.data) ?? false
    const staleSelection = new Error(
      'Render the current KCL and select the edges again.'
    )
    if (
      supportsOfflineSubmit &&
      !isCodeTheSame(kclManager.lastSuccessfulCode, code)
    ) {
      return Promise.reject(staleSelection)
    }
    const doc = supportsOfflineSubmit ? kclManager.editorState.doc : undefined
    const { artifactGraph } = kclManager
    const codemodResult = await runModelingCodemod({
      codemod,
      commandArgs: input.data,
      kclManager,
      wasmInstance: input.wasmInstance,
      sourceSnapshot: supportsOfflineSubmit
        ? { ast: kclManager.ast, code }
        : undefined,
    })
    if (err(codemodResult)) return Promise.reject(codemodResult)

    if (!navigator.onLine && localSceneDisconnected && supportsOfflineSubmit) {
      const selectionIsCurrent = () =>
        kclManager.path === path &&
        kclManager.editorState.doc === doc &&
        kclManager.artifactGraph === artifactGraph &&
        !kclManager.hasPendingOnlineExecution

      const wasmInstance =
        input.wasmInstance ?? (await kclManager.wasmInstancePromise)
      if (!selectionIsCurrent()) return Promise.reject(staleSelection)
      const proposedCode = recast(codemodResult.modifiedAst, wasmInstance)
      if (err(proposedCode)) return Promise.reject(proposedCode)
      const parsed = parse(proposedCode, wasmInstance)
      if (err(parsed)) return Promise.reject(parsed)
      if (!resultIsOk(parsed))
        return Promise.reject(
          new Error('Could not parse the proposed KCL change.')
        )
      const validation = await mockExecAstAndReportErrors(
        parsed.program,
        input.rustContext
      )
      if (isErr(validation)) return Promise.reject(validation)
      if (!selectionIsCurrent()) return Promise.reject(staleSelection)
      if (proposedCode === code) return

      // Keep the rendered artifact graph paired with the old preview until Engine runs.
      kclManager.updateCodeEditor(
        proposedCode,
        { shouldWriteToDisk: true },
        {
          annotations: [isolateHistory.of('full')],
        }
      )
      if (kclManager.code !== proposedCode) {
        return Promise.reject(
          new Error('Could not apply the change to the KCL editor.')
        )
      }
      kclManager.queueCurrentCodeForOnlineExecution()
      toast('KCL updated. Preview will render when Engine reconnects.')
      return
    }

    // Draft against the displayed topology before replacing the Engine model.
    if (
      kclManager.engineCommandManager.localSceneDisconnected.peek() &&
      !(await kclManager.ensureEngineModel(true))
    ) {
      return Promise.reject(
        new Error('Could not connect to Engine to apply the command.')
      )
    }
    if (
      kclManager.path !== path ||
      kclManager.code !== code ||
      (supportsOfflineSubmit && kclManager.editorState.doc !== doc)
    ) {
      return Promise.reject(
        new Error('The source changed. Try the command again.')
      )
    }

    await updateModelingState(
      codemodResult.modifiedAst,
      EXECUTION_TYPE_REAL,
      kclManager,
      {
        focusPath: normalizeFocusPath(codemod, codemodResult, input.data),
      }
    )
  }
}
