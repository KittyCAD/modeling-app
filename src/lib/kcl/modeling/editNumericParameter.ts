import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { KclManager } from '@src/lang/KclManager'
import { pathToNodeFromRustNodePath } from '@src/lang/wasm'
import { isCodeTheSame } from '@src/lib/codeEditor'
import type { Command } from '@src/lib/commandTypes'
import { runCommand } from '@src/lib/commands/operation'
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
  request: NumericParameterEdit
): Promise<Error | undefined> {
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
  const codeBefore = model.code
  const completionController = new AbortController()
  const onAbort = () => completionController.abort(request.signal?.reason)
  request.signal?.addEventListener('abort', onAbort, { once: true })
  const completion = model.waitForNextExecution(completionController.signal)
  void completion.catch(() => undefined)
  try {
    const result = await runCommand(command, { nodeToEdit, value })
    if (result instanceof Error) return result
    const status = await completion
    if (
      status !== 'completed' ||
      isCodeTheSame(model.code, codeBefore) ||
      !isCodeTheSame(model.code, model.lastSuccessfulCode)
    )
      return new Error(
        'The parameter edit did not finish. Review the model before retrying.'
      )
    return undefined
  } catch (error) {
    request.signal?.throwIfAborted()
    return error instanceof Error
      ? error
      : new Error('The parameter edit did not finish.')
  } finally {
    completionController.abort()
    request.signal?.removeEventListener('abort', onAbort)
  }
}
