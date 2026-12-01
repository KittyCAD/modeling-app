import type { Diagnostic } from '@codemirror/lint'
import { phase } from '@src/lib/test062Profile'
import { lspCodeActionEvent } from '@kittycad/codemirror-lsp-client'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { LegacyAngleRefactorMeta } from '@rust/kcl-lib/bindings/LegacyAngleRefactorMeta'

import { KCLError, toUtf16 } from '@src/lang/errors'
import { executeAstMock as executeAstMockImpl } from '@src/lang/executeAstMock'
import {
  type Z0006RefactorCache,
  resolveRefactorLintActions,
} from '@src/lang/lintRefactorActions'
import type { ArtifactGraph } from '@src/lang/wasm'
import type {
  DirectTagFilletMeta,
  EdgeRefactorMeta,
  ExecCallbacks,
  ExecState,
  Program,
} from '@src/lang/wasm'
import { emptyExecState, kclLint } from '@src/lang/wasm'
import { EXECUTE_AST_INTERRUPT_ERROR_STRING } from '@src/lib/constants'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { isArray } from '@src/lib/utils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE } from '@src/lib/engineConnection/utils'
import type { EditorView } from 'codemirror'
export type { ToolTip } from '@src/lang/toolTips'
export { isToolTip, toolTips } from '@src/lang/toolTips'

interface ExecutionResult {
  logs: string[]
  errors: KCLError[]
  execState: ExecState
  isInterrupted: boolean
}

export async function executeAst({
  ast,
  rustContext,
  path,
  callbacks,
  traceRun,
}: {
  ast: Node<Program>
  rustContext: RustContext
  path?: string
  callbacks?: ExecCallbacks
  traceRun?: string
}): Promise<ExecutionResult> {
  try {
    const settings = jsAppSettings(rustContext.settingsActor)
    const execState = await rustContext.execute(
      ast,
      settings,
      path,
      callbacks,
      traceRun
    )
    phase(traceRun, 'drain.start')
    await rustContext.waitForAllEngineModelingCommands()
    phase(traceRun, 'drain.done')
    return {
      logs: [],
      errors: [],
      execState,
      isInterrupted: false,
    }
  } catch (e) {
    return handleExecuteError(e)
  }
}

export const executeAstMock = executeAstMockImpl

function getFirstExecutionErrorMessage(e: unknown): string | undefined {
  if (!isArray(e)) return undefined
  const firstErrorResult = e[0]
  if (
    !firstErrorResult ||
    typeof firstErrorResult !== 'object' ||
    !('errors' in firstErrorResult) ||
    !isArray(firstErrorResult.errors)
  ) {
    return undefined
  }
  const firstError = firstErrorResult.errors[0]
  if (
    !firstError ||
    typeof firstError !== 'object' ||
    !('message' in firstError) ||
    typeof firstError.message !== 'string'
  ) {
    return undefined
  }
  return firstError.message
}

function handleExecuteError(e: unknown): ExecutionResult {
  let isInterrupted = false

  if (e instanceof KCLError) {
    // Detect if it is a force interrupt error which is not a KCL processing error.
    if (
      e.msg.includes(EXECUTE_AST_INTERRUPT_ERROR_STRING) ||
      e.msg.includes('Failed to wait for promise from send modeling command') ||
      e.msg.includes(
        'no connection to send on, connection manager called tearDown()'
      ) ||
      e.msg.includes(REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE)
    ) {
      isInterrupted = true
    }
    const execState = emptyExecState()
    // We're passing back those so the user can still fix issues in p&c
    execState.variables = e.variables
    execState.operations = e.operations
    execState.artifactGraph = e.artifactGraph
    execState.engineSceneGeneration = e.engineSceneGeneration
    return {
      errors: [e],
      logs: [],
      execState,
      isInterrupted,
    }
  } else {
    const executionErrorMessage = getFirstExecutionErrorMessage(e)
    if (executionErrorMessage) {
      isInterrupted =
        executionErrorMessage.includes(
          'no connection to send on, connection manager called tearDown()'
        ) ||
        executionErrorMessage.includes(
          'Failed to wait for promise from send modeling command'
        ) ||
        executionErrorMessage.includes(REJECTED_TOO_EARLY_WEBSOCKET_MESSAGE)
    }

    console.log(e)
    return {
      logs: [String(e)],
      errors: [],
      execState: emptyExecState(),
      isInterrupted,
    }
  }
}

export async function lintAst({
  traceRun,
  ast,
  sourceCode,
  instance,
  edgeRefactorMetadata,
  directTagFilletMetadata,
  legacyAngleRefactorMetadata,
  artifactGraph,
}: {
  ast: Node<Program>
  sourceCode: string
  traceRun?: string
  instance: ModuleType
  edgeRefactorMetadata?: EdgeRefactorMeta[]
  directTagFilletMetadata?: DirectTagFilletMeta[]
  legacyAngleRefactorMetadata: LegacyAngleRefactorMeta[]
  artifactGraph?: ArtifactGraph
}): Promise<Array<Diagnostic>> {
  try {
    const discovered_findings = await kclLint(ast, instance)
    phase(traceRun, 'lint.nativeDone', discovered_findings.length)

    // Process findings and add any available async refactor actions.
    const z0006RefactorCache: Z0006RefactorCache = {}
    const diagnosticsPromises = discovered_findings.map(async (lint) => {
      let actions
      const suggestion = lint.suggestion

      if (suggestion) {
        actions = [
          {
            name: suggestion.title,
            apply: (view: EditorView, from: number, to: number) => {
              view.dispatch({
                changes: {
                  from: toUtf16(suggestion.source_range[0], sourceCode),
                  to: toUtf16(suggestion.source_range[1], sourceCode),
                  insert: suggestion.insert,
                },
                annotations: [lspCodeActionEvent],
              })
            },
          },
        ]
      } else {
        const refactorResult = await resolveRefactorLintActions({
          lint,
          ast,
          sourceCode,
          instance,
          edgeRefactorMetadata,
          directTagFilletMetadata,
          legacyAngleRefactorMetadata,
          artifactGraph,
          z0006RefactorCache,
        })
        actions = refactorResult.actions
      }

      const diagnostic = {
        from: toUtf16(lint.pos[0], sourceCode),
        to: toUtf16(lint.pos[1], sourceCode),
        message: lint.finding.title,
        severity: 'info',
        actions,
      } as const

      return diagnostic
    })

    return await Promise.all(diagnosticsPromises)
  } catch (e) {
    console.log(e)
    return []
  }
}
