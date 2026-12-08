import { describe, expect, it, vi } from 'vitest'

import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { KclManager } from '@src/lang/KclManager'
import {
  mockExecAstAndReportErrors,
  updateModelingState,
} from '@src/lang/modelingWorkflows'
import {
  createModelingCodemodActor,
  createModelingCodemodReviewValidation,
  defineModelingCodemod,
} from '@src/lang/modifyAst/modelingCodemod'
import type { Program } from '@src/lang/wasm'
import type RustContext from '@src/lib/rustContext'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { signal } from '@preact/signals-core'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

vi.mock('@src/lang/modelingWorkflows', () => ({
  mockExecAstAndReportErrors: vi.fn(),
  updateModelingState: vi.fn(),
}))

describe('createModelingCodemodReviewValidation', () => {
  it('snapshots the code and AST together after WASM resolves', async () => {
    const initialCode = 'part = extrude(sketch, length = 10)'
    let currentCode = initialCode
    const initialAst = { start: 0, end: initialCode.length } as Node<Program>
    let currentAst = initialAst
    const currentCodeAfterWasm = 'part = extrude(sketch, length = 20)'
    const currentAstAfterWasm = {
      start: 0,
      end: currentCodeAfterWasm.length,
    } as Node<Program>
    const proposedCode = 'part = extrude(sketch, length = -10)'
    const modifiedAst = { start: 0, end: proposedCode.length } as Node<Program>
    const wasmInstance = {
      recast_wasm: vi.fn().mockReturnValue(proposedCode),
    } as unknown as ModuleType
    const kclManager = {
      get ast() {
        return currentAst
      },
      get code() {
        return currentCode
      },
      fileSettings: {},
    } as KclManager
    const executionError = new Error('Mock execution failed')
    vi.mocked(mockExecAstAndReportErrors).mockResolvedValueOnce(executionError)

    const run = vi.fn(({ ast }: { ast: Node<Program> }) => {
      expect(ast).toBe(currentAstAfterWasm)
      return {
        modifiedAst,
        pathToNode: [],
      }
    })
    const validate = createModelingCodemodReviewValidation(
      defineModelingCodemod({
        run,
      })
    )

    let resolveWasmInstance: (wasmInstance: ModuleType) => void = () => {}
    const wasmInstancePromise = new Promise<ModuleType>((resolve) => {
      resolveWasmInstance = resolve
    })
    const resultPromise = validate(
      {
        argumentsToSubmit: {},
        wasmInstancePromise,
      },
      {
        getSnapshot: () => ({
          context: {
            engineCommandManager: {
              connection: { connected: true },
            } as unknown as ConnectionManager,
            kclManager,
            rustContext: {} as RustContext,
          },
        }),
      }
    )
    currentCode = currentCodeAfterWasm
    currentAst = currentAstAfterWasm
    resolveWasmInstance(wasmInstance)
    const result = await resultPromise

    expect(run).toHaveBeenCalledOnce()
    expect(result).toBeInstanceOf(Error)
    expect(result?.message).toBe(executionError.message)
    expect(result?.cause).toBe(executionError)
    expect(result?.reviewDetails).toEqual({
      type: 'codemod',
      currentCode: currentCodeAfterWasm,
      proposedCode,
    })
    expect(wasmInstance.recast_wasm).toHaveBeenCalledWith(
      JSON.stringify(modifiedAst)
    )
  })
})

it('keeps disconnected codemod review offline and wakes before committing', async () => {
  const engineCommandManager = {
    localSceneDisconnected: signal(true),
  } as ConnectionManager
  const modifiedAst = { start: 0, end: 4 } as Node<Program>
  const ensureEngineModel = vi.fn(async () => true)
  let code = 'old'
  const kclManager = {
    ast: { start: 0, end: 2 },
    get code() {
      return code
    },
    path: 'main.kcl',
    fileSettings: {},
    engineCommandManager,
    ensureEngineModel,
  } as unknown as KclManager
  const wasmInstance = {} as ModuleType
  const rustContext = {} as RustContext
  const codemod = defineModelingCodemod({
    run: () => ({ modifiedAst, pathToNode: [] }),
  })

  const review = createModelingCodemodReviewValidation(codemod)
  await expect(
    review(
      {
        argumentsToSubmit: {},
        wasmInstancePromise: Promise.resolve(wasmInstance),
      },
      {
        getSnapshot: () => ({
          context: { engineCommandManager, kclManager, rustContext },
        }),
      }
    )
  ).resolves.toBeUndefined()
  expect(ensureEngineModel).not.toHaveBeenCalled()

  const commit = createModelingCodemodActor(codemod)
  await commit({ input: { data: {}, kclManager, rustContext, wasmInstance } })
  expect(ensureEngineModel).toHaveBeenCalledOnce()
  expect(ensureEngineModel).toHaveBeenCalledBefore(
    vi.mocked(updateModelingState)
  )

  vi.mocked(updateModelingState).mockClear()
  ensureEngineModel.mockImplementationOnce(async () => {
    code = 'new'
    return true
  })
  await expect(
    commit({ input: { data: {}, kclManager, rustContext, wasmInstance } })
  ).rejects.toThrow('The source changed.')
  expect(updateModelingState).not.toHaveBeenCalled()
})

it('commits only a current, locally validated offline codemod', async () => {
  const originalDoc = {}
  let doc = originalDoc
  const originalCode = 'original code'
  const proposedCode = 'proposed code'
  let code = originalCode
  let pendingRender = false
  const modifiedAst = {
    start: 0,
    end: 4,
    kcl_version: '3.0',
  } as unknown as Node<Program>
  const wasmInstance = {
    recast_wasm: vi.fn().mockReturnValue(proposedCode),
    parse_wasm: vi.fn().mockReturnValue([modifiedAst, []]),
  } as unknown as ModuleType
  const ensureEngineModel = vi.fn()
  const updateCodeEditor = vi.fn((newCode: string) => {
    code = newCode
  })
  const queueCurrentCodeForOnlineExecution = vi.fn()
  const kclManager = {
    ast: modifiedAst,
    get code() {
      return code
    },
    get editorState() {
      return { doc }
    },
    get hasPendingOnlineExecution() {
      return pendingRender
    },
    lastSuccessfulCode: originalCode,
    artifactGraph: new Map(),
    path: 'main.kcl',
    fileSettings: {},
    engineCommandManager: { localSceneDisconnected: signal(true) },
    ensureEngineModel,
    queueCurrentCodeForOnlineExecution,
    updateCodeEditor,
  } as unknown as KclManager
  const submit = createModelingCodemodActor(
    defineModelingCodemod({ run: () => ({ modifiedAst, pathToNode: [] }) }),
    () => true
  )
  const input = {
    data: {},
    kclManager,
    rustContext: {} as RustContext,
    wasmInstance,
  }

  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    pendingRender = true
    await expect(submit({ input })).rejects.toThrow(
      'Render the pending KCL changes'
    )
    pendingRender = false

    code = proposedCode
    await expect(submit({ input })).rejects.toThrow('select the edges again')
    code = originalCode

    vi.mocked(mockExecAstAndReportErrors).mockResolvedValueOnce(
      new Error('Validation failed')
    )
    await expect(submit({ input })).rejects.toThrow('Validation failed')

    vi.mocked(mockExecAstAndReportErrors).mockImplementationOnce(async () => {
      // Navigation or undo can replace a document with identical text.
      doc = {}
    })
    await expect(submit({ input })).rejects.toThrow('select the edges again')
    expect(updateCodeEditor).not.toHaveBeenCalled()
    expect(queueCurrentCodeForOnlineExecution).not.toHaveBeenCalled()

    await submit({ input })
    expect(updateCodeEditor).toHaveBeenCalledOnce()
    expect(updateCodeEditor).toHaveBeenCalledWith(
      proposedCode,
      {
        shouldWriteToDisk: true,
      },
      expect.objectContaining({ annotations: expect.any(Array) })
    )
    expect(queueCurrentCodeForOnlineExecution).toHaveBeenCalledOnce()
    expect(ensureEngineModel).not.toHaveBeenCalled()
  } finally {
    online.mockRestore()
  }
})
