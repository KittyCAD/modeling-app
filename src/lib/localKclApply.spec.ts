import { beforeEach, describe, expect, test, vi } from 'vitest'

const parse = vi.hoisted(() => vi.fn())
const recast = vi.hoisted(() => vi.fn())
const executeAstMock = vi.hoisted(() => vi.fn())
const updateModelingState = vi.hoisted(() => vi.fn())
const kclManager = vi.hoisted(() => ({
  wasmInstancePromise: Promise.resolve({}),
  rustContext: {},
  codeSignal: { value: '' },
  lastSuccessfulCode: '',
  isExecuting: false,
  errors: [],
}))

vi.mock('@src/lang/wasm', () => ({
  parse,
  recast,
  resultIsOk: () => true,
}))
vi.mock('@src/lang/executeAstMock', () => ({ executeAstMock }))
vi.mock('@src/lang/modelingWorkflows', () => ({ updateModelingState }))
vi.mock('@src/lib/boot', () => ({
  app: {
    singletons: { kclManager },
    engineCommandManager: { started: true },
  },
}))

import { applyLocalKclAppend } from '@src/lib/localKclApply'

beforeEach(() => {
  parse.mockReset()
  recast.mockReset()
  executeAstMock.mockReset().mockResolvedValue({
    errors: [],
    logs: [],
    isInterrupted: false,
  })
  updateModelingState.mockReset()
  kclManager.codeSignal.value = ''
  kclManager.lastSuccessfulCode = ''
})

describe('applyLocalKclAppend', () => {
  test('uses a fresh feature name when the model repeats an existing one', async () => {
    const existingStatement = {
      type: 'VariableDeclaration',
      declaration: { id: { name: 'appearance001' } },
    }
    const proposedStatement = {
      type: 'VariableDeclaration',
      declaration: { id: { name: 'appearance001' } },
    }
    parse
      .mockReturnValueOnce({ program: { body: [existingStatement] } })
      .mockReturnValueOnce({
        program: { body: [existingStatement, proposedStatement] },
      })
    recast.mockImplementation(
      (program) => program.body.at(-1).declaration.id.name
    )
    updateModelingState.mockImplementation(async (program) => {
      const code = recast(program)
      kclManager.codeSignal.value = code
      kclManager.lastSuccessfulCode = code
    })

    const result = await applyLocalKclAppend(
      'appearance001 = appearance(block, color = "#0000FF")',
      'appearance001 = appearance(block, color = "#FFFFFF")',
      undefined,
      () => undefined
    )

    expect(result).toEqual({ status: 'applied' })
    expect(proposedStatement.declaration.id.name).toBe('appearance002')
    expect(updateModelingState).toHaveBeenCalledOnce()
  })
})
