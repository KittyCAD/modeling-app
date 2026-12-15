import { executeAstMock } from '@src/lang/executeAstMock'
import { findUniqueName } from '@src/lang/create'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import { parse, recast, resultIsOk } from '@src/lang/wasm'
import { app } from '@src/lib/boot'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import { appendLocalKclStatement } from '@src/lib/localKclPatch'
import { isErr } from '@src/lib/trap'

export type LocalKclContextChange = 'file' | 'code' | 'selection' | undefined

export type LocalKclApplication =
  | { status: 'applied' }
  | { status: 'unavailable'; reason: string }

function staleContext(
  getContextChange: () => LocalKclContextChange
): LocalKclApplication | undefined {
  const change = getContextChange()
  if (!change) return undefined
  return {
    status: 'unavailable',
    reason:
      change === 'file'
        ? 'The active file changed while this request was running. Send it again.'
        : change === 'code'
          ? 'The KCL changed while this request was running. Send it again.'
          : 'The selection changed while this request was running. Send it again.',
  }
}

export async function applyLocalKclAppend(
  append: string,
  currentCode: string,
  signal: AbortSignal | undefined,
  getContextChange: () => LocalKclContextChange
): Promise<LocalKclApplication> {
  signal?.throwIfAborted()
  const initialChange = staleContext(getContextChange)
  if (initialChange) return initialChange

  const kclManager = app.singletons.kclManager
  if (!app.engineCommandManager.started || kclManager.isExecuting) {
    return {
      status: 'unavailable',
      reason: 'Wait for the CAD scene to finish loading, then retry.',
    }
  }
  const wasmInstance = await kclManager.wasmInstancePromise
  const original = parse(currentCode, wasmInstance)
  if (isErr(original) || !resultIsOk(original)) {
    return {
      status: 'unavailable',
      reason: 'The current KCL must parse before a local edit.',
    }
  }

  const updatedCode = appendLocalKclStatement(currentCode, append)
  if (isErr(updatedCode)) {
    return { status: 'unavailable', reason: updatedCode.message }
  }
  const updated = parse(updatedCode, wasmInstance)
  if (isErr(updated)) {
    return { status: 'unavailable', reason: updated.message }
  }
  if (!resultIsOk(updated)) {
    return {
      status: 'unavailable',
      reason:
        updated.errors.map((issue) => issue.message).join('\n') ||
        'The proposed KCL does not parse.',
    }
  }
  const lastStatement = updated.program.body.at(-1)
  if (
    updated.program.body.length !== original.program.body.length + 1 ||
    lastStatement?.type !== 'VariableDeclaration'
  ) {
    return {
      status: 'unavailable',
      reason: 'The local model must add exactly one KCL feature.',
    }
  }
  const newName = lastStatement.declaration.id.name
  if (
    original.program.body.some(
      (statement) =>
        statement.type === 'VariableDeclaration' &&
        statement.declaration.id.name === newName
    )
  ) {
    lastStatement.declaration.id.name = findUniqueName(
      original.program,
      newName
    )
  }

  const mock = await executeAstMock({
    ast: updated.program,
    rustContext: kclManager.rustContext,
  })
  if (mock.errors.length || mock.logs.length || mock.isInterrupted) {
    return {
      status: 'unavailable',
      reason:
        [...mock.errors.map((error) => error.message), ...mock.logs].join(
          '\n'
        ) || 'The KCL edit did not pass local execution.',
    }
  }
  signal?.throwIfAborted()
  const finalChange = staleContext(getContextChange)
  if (finalChange) return finalChange
  const expectedCode = recast(updated.program, wasmInstance)
  if (isErr(expectedCode)) {
    return { status: 'unavailable', reason: expectedCode.message }
  }

  try {
    await updateModelingState(
      updated.program,
      EXECUTION_TYPE_REAL,
      kclManager,
      { skipErrorsOnMockExecution: true }
    )
  } catch (error) {
    return {
      status: 'unavailable',
      reason:
        error instanceof Error
          ? error.message
          : 'Could not apply the KCL edit.',
    }
  }
  if (kclManager.codeSignal.value !== expectedCode) {
    return {
      status: 'unavailable',
      reason: 'The KCL edit was not saved. Check the active file and retry.',
    }
  }
  if (kclManager.errors.length) {
    return {
      status: 'unavailable',
      reason: `KCL was updated, but CAD execution failed: ${kclManager.errors.map((error) => error.message).join('; ')}`,
    }
  }
  if (
    kclManager.isExecuting ||
    kclManager.lastSuccessfulCode !== expectedCode
  ) {
    return {
      status: 'unavailable',
      reason: 'KCL was updated, but CAD execution did not complete.',
    }
  }
  return { status: 'applied' }
}
