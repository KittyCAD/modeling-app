import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { KclManager } from '@src/lang/KclManager'
import { executeAstMock } from '@src/lang/executeAstMock'
import type { Program } from '@src/lang/wasm'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lang/executeAstMock', () => ({ executeAstMock: vi.fn() }))

it('does not commit a canceled parameter edit after mock validation', async () => {
  const validation = Promise.withResolvers<{ errors: [] }>()
  vi.mocked(executeAstMock).mockReturnValue(validation.promise as never)
  const updateAst = vi.fn()
  const updateEditor = vi.fn()
  const model = {
    rustContext: {},
    updateAst,
    updateEditorWithAstAndWriteToFile: updateEditor,
  } as unknown as KclManager
  const abort = new AbortController()

  const edit = updateModelingState(
    {} as Node<Program>,
    EXECUTION_TYPE_REAL,
    model,
    { signal: abort.signal }
  )
  expect(executeAstMock).toHaveBeenCalledOnce()
  abort.abort()
  validation.resolve({ errors: [] })

  await expect(edit).rejects.toMatchObject({ name: 'AbortError' })
  expect(updateAst).not.toHaveBeenCalled()
  expect(updateEditor).not.toHaveBeenCalled()
})
