import { parse, resultIsOk, recast } from '@src/lang/wasm'
import { codemodSelections } from '@src/lib/kcl/tools/focus'
import type { Node } from '@rust/kcl-lib/bindings/Node'

import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { ExecuteCode } from '@src/lib/kcl/execution/results'
import { executeAstMock } from '@src/lang/executeAstMock'
import type { PathToNode, Program } from '@src/lang/wasm'
import type { ExecutionType } from '@src/lib/constants'
import { EXECUTION_TYPE_MOCK, EXECUTION_TYPE_REAL } from '@src/lib/constants'
import type { MockExecution } from '@src/lang/executeAstMock'
import { err } from '@src/lib/trap'

export async function mockExecAstAndReportErrors(
  ast: Node<Program>,
  rustContext: MockExecution
): Promise<undefined | Error> {
  const { errors } = await executeAstMock({ ast, rustContext })
  if (errors.length > 0) {
    return new Error(errors.map((e) => e.message).join('\n'))
  }
}

/**
 * Recast and check a proposed program against the document it came from.
 * A stale proposal leaves newer edits intact. The shared Editor handles history
 * and persistence, and the runtime publishes the program for the accepted text.
 */
export async function updateModelingState(
  ast: Node<Program>,
  executionType: ExecutionType,
  kclManager: ModelingEdit,
  options?: {
    focusPath?: Array<PathToNode>
    isDeleting?: boolean
    skipErrorsOnMockExecution?: boolean
  }
): Promise<void> {
  const before = kclManager.source.editorState.doc
  const wasm = await kclManager.wasmInstancePromise
  const text = recast(ast, wasm)
  if (err(text)) return Promise.reject(text)
  const parsed = parse(text, wasm)
  const program = !err(parsed) && resultIsOk(parsed) ? parsed.program : null
  if (!program)
    return Promise.reject(new Error('Cannot apply an invalid modeling edit.'))
  if (!program.body.length && !options?.isDeleting) return
  if (
    !options?.skipErrorsOnMockExecution ||
    executionType === EXECUTION_TYPE_MOCK
  ) {
    const error = await mockExecAstAndReportErrors(
      program,
      kclManager.rustContext
    )
    if (error) return Promise.reject(error)
  }
  const focus = options?.focusPath
    ? codemodSelections(program, options.focusPath, wasm)
    : undefined
  if (err(focus)) return Promise.reject(focus)
  if (kclManager.source.editorState.doc !== before)
    return Promise.reject(
      new Error('The document changed during the modeling edit.')
    )
  kclManager.source.updateCodeEditor(text)
  if (kclManager.code !== text) return

  if (focus) kclManager.source.selectRange(focus)
  if (executionType === EXECUTION_TYPE_REAL) await kclManager.executeCode()
}

/** A codemod needs a current document, a parser and the ability to submit a change. */
export type ModelingEdit = Pick<
  InteractionInputs,
  'rustContext' | 'wasmInstancePromise'
> &
  Pick<ModelingResults, 'code'> & {
    source: Pick<
      ModelingSource,
      'editorState' | 'selectRange' | 'updateCodeEditor'
    >
    executeCode: ExecuteCode
  }
