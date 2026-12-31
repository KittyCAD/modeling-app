import { describe, expect, test, vi } from 'vitest'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { KclManager } from '@src/lang/KclManager'
import type { Program } from '@src/lang/wasm'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'

const ast = {} as Node<Program>

function modelWithExecution(
  execute: (model: {
    code: string
    lastSuccessfulCode: string
  }) => Promise<void>
) {
  const model = {
    code: 'before',
    lastSuccessfulCode: 'before',
    updateAst: vi.fn(async () => ({ newAst: ast })),
    updateEditorWithAstAndWriteToFile: vi.fn(async () => {
      model.code = 'after'
    }),
    executeAst: vi.fn(async () => execute(model)),
  }
  return model
}

describe('updateModelingState execution result', () => {
  test('reports the code that executed', async () => {
    const model = modelWithExecution(async (current) => {
      current.lastSuccessfulCode = current.code
    })
    const result = await updateModelingState(
      ast,
      EXECUTION_TYPE_REAL,
      model as unknown as KclManager,
      { skipErrorsOnMockExecution: true }
    )
    expect(result).toEqual({
      committedCode: 'after',
      executionSucceeded: true,
    })
  })

  test('keeps committed code visible while reporting a caught engine error', async () => {
    const failure = new Error('Engine rejected the edit')
    const model = modelWithExecution(async () => {
      throw failure
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const result = await updateModelingState(
        ast,
        EXECUTION_TYPE_REAL,
        model as unknown as KclManager,
        { skipErrorsOnMockExecution: true }
      )
      expect(result).toEqual({
        committedCode: 'after',
        executionSucceeded: false,
        executionError: failure,
      })
      expect(model.code).toBe('after')
    } finally {
      log.mockRestore()
    }
  })

  test('does not report a deferred execution as successful', async () => {
    const model = modelWithExecution(async () => undefined)
    const result = await updateModelingState(
      ast,
      EXECUTION_TYPE_REAL,
      model as unknown as KclManager,
      { skipErrorsOnMockExecution: true }
    )
    expect(result.executionSucceeded).toBe(false)
  })
})
