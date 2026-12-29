/**
 * Mock AST execution and input expression evaluation without sending commands to the engine.
 * Extracted from langHelpers to avoid circular dependency: kclHelpers -> langHelpers -> edges -> faces -> kclHelpers.
 */

import type { Node } from '@rust/kcl-lib/bindings/Node'

import { KCLError } from '@src/lang/errors'
import type { ExecCallbacks, ExecState, Program } from '@src/lang/wasm'
import { emptyExecState } from '@src/lang/wasm'
import { isExecutionInterruption } from '@src/lang/executionInterruption'
import type RustContext from '@src/lib/rustContext'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'

export interface ExecutionResultMock {
  logs: string[]
  errors: KCLError[]
  execState: ExecState
  isInterrupted: boolean
}

function handleExecuteError(e: unknown): ExecutionResultMock {
  const isInterrupted = isExecutionInterruption(e)

  if (e instanceof KCLError) {
    const execState = emptyExecState()
    execState.variables = e.variables
    execState.operations = e.operations
    execState.artifactGraph = e.artifactGraph
    return {
      errors: [e],
      logs: [],
      execState,
      isInterrupted,
    }
  }

  if (!isInterrupted) console.log(e)
  return {
    logs: isInterrupted ? [] : [e instanceof Error ? e.message : String(e)],
    errors: [],
    execState: emptyExecState(),
    isInterrupted,
  }
}

export type MockExecution = Pick<
  RustContext,
  'settingsActor' | 'executeMock' | 'waitForAllEngineModelingCommands'
>

export async function executeAstMock({
  ast,
  rustContext,
  path,
  usePrevMemory,
  callbacks,
}: {
  ast: Node<Program>
  rustContext: MockExecution
  path?: string
  usePrevMemory?: boolean
  callbacks?: ExecCallbacks
}): Promise<ExecutionResultMock> {
  try {
    const settings = jsAppSettings(rustContext.settingsActor)
    const execState = await rustContext.executeMock(
      ast,
      settings,
      path,
      usePrevMemory,
      callbacks
    )

    await rustContext.waitForAllEngineModelingCommands()
    return {
      logs: [],
      errors: [],
      execState,
      isInterrupted: false,
    }
  } catch (e: unknown) {
    return handleExecuteError(e)
  }
}

/** Evaluate a temporary input program using the current model's settings and variables. */
export async function evaluateExpression({
  ast,
  rustContext,
}: {
  ast: Node<Program>
  rustContext: Pick<
    RustContext,
    'evaluateExpression' | 'waitForAllEngineModelingCommands'
  >
}): Promise<ExecutionResultMock> {
  try {
    const execState = await rustContext.evaluateExpression(ast)
    await rustContext.waitForAllEngineModelingCommands()
    return {
      logs: [],
      errors: [],
      execState,
      isInterrupted: false,
    }
  } catch (e: unknown) {
    return handleExecuteError(e)
  }
}
