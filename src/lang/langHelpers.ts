import type { Diagnostic } from '@codemirror/lint'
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
import { isExecutionInterruption } from '@src/lang/executionInterruption'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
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
  source,
}: {
  ast: Node<Program>
  rustContext: RustContext
  path?: string
  callbacks?: ExecCallbacks
  source?: string
}): Promise<ExecutionResult> {
  try {
    const settings = jsAppSettings(rustContext.settingsActor)
    const execState = await rustContext.execute(
      ast,
      settings,
      path,
      callbacks,
      source
    )
    await rustContext.waitForAllEngineModelingCommands()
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

function handleExecuteError(e: unknown): ExecutionResult {
  const isInterrupted = isExecutionInterruption(e)

  if (e instanceof KCLError) {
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
    if (!isInterrupted) console.log(e)
    return {
      logs: isInterrupted ? [] : [String(e)],
      errors: [],
      execState: emptyExecState(),
      isInterrupted,
    }
  }
}

export async function lintAst({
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
  instance: ModuleType
  edgeRefactorMetadata?: EdgeRefactorMeta[]
  directTagFilletMetadata?: DirectTagFilletMeta[]
  legacyAngleRefactorMetadata: LegacyAngleRefactorMeta[]
  artifactGraph?: ArtifactGraph
}): Promise<Array<Diagnostic>> {
  try {
    const discovered_findings = await kclLint(ast, instance)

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
