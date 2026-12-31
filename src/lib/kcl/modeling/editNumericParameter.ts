import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { KclManager } from '@src/lang/KclManager'
import { pathToNodeFromRustNodePath } from '@src/lang/wasm'
import { isCodeTheSame } from '@src/lib/codeEditor'
import type { Command } from '@src/lib/commandTypes'
import { runCommand } from '@src/lib/commands/operation'
import type { ModelingEditReceipt } from '@src/lib/kcl/modeling/receipt'
import { stringToKclExpression } from '@src/lib/kclHelpers'
import { isErr } from '@src/lib/trap'

export type NumericParameterEdit = {
  name: string
  expression: string
  signal?: AbortSignal
  beforeApply?: () => Error | undefined
}

export async function editNumericParameter(
  model: KclManager,
  command: Command,
  request: NumericParameterEdit,
  awaitNativeExecution?: (source: string) => Promise<Error | undefined>
): Promise<Error | ModelingEditReceipt> {
  if (!isCodeTheSame(model.code, model.lastSuccessfulCode))
    return new Error(
      'Wait for the model to finish executing before editing a parameter.'
    )

  const matches = model.operations.filter(
    (
      operation
    ): operation is Extract<Operation, { type: 'VariableDeclaration' }> =>
      operation.type === 'VariableDeclaration' &&
      operation.name === request.name &&
      operation.value.type === 'Number'
  )
  if (matches.length !== 1)
    return new Error(
      `Find one executed numeric parameter named ${request.name}, then retry.`
    )

  const value = await stringToKclExpression(
    request.expression,
    model.rustContext
  )
  if (isErr(value) || 'errors' in value)
    return new Error('That value is not a valid KCL parameter expression.')

  request.signal?.throwIfAborted()
  const blocked = request.beforeApply?.()
  if (blocked) return blocked

  const nodeToEdit = pathToNodeFromRustNodePath(matches[0].nodePath).slice(
    0,
    -1
  )
  const pathBefore = model.path
  const codeBefore = model.code
  try {
    const result = await runCommand(
      command,
      { nodeToEdit, value },
      request.signal ? { signal: request.signal } : undefined
    )
    if (result instanceof Error) return result
    const codeAfter = model.code
    if (
      model.path !== pathBefore ||
      isCodeTheSame(codeAfter, codeBefore) ||
      !isCodeTheSame(codeAfter, model.lastSuccessfulCode)
    )
      return new Error(
        'The parameter edit did not finish. Review the model before retrying.'
      )
    let execution: Error | undefined
    try {
      execution = await awaitNativeExecution?.(codeAfter)
    } catch (error) {
      execution =
        error instanceof Error
          ? error
          : new Error('KCL scene execution failed.')
    }
    if (execution)
      return new Error(
        `The KCL edit was saved, but the model did not finish updating: ${execution.message}. Undo the edit or review the KCL before retrying.`,
        { cause: execution }
      )
    if (model.path !== pathBefore || !isCodeTheSame(model.code, codeAfter))
      return new Error(
        'The model changed before the parameter edit finished. Review the model before retrying.'
      )
    return {
      kind: 'modeling-edit',
      command: 'parameter.edit',
      file: pathBefore,
      commit: 'changed',
      scene: 'succeeded',
    }
  } catch (error) {
    return error instanceof Error
      ? error
      : new Error('The parameter edit did not finish.')
  }
}
