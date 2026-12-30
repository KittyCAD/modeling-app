import { updateModelingState } from '@src/lang/modelingWorkflows'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import { createEmptyAst } from '@src/editor/plugins/ast'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { expect, it } from 'vitest'

it('rejects accidental empty programs but allows an explicit delete through shared history', async () => {
  const view = await openMachineTestView()
  try {
    const { featureTree: model } = view.owner
    const before = model.code
    await updateModelingState(createEmptyAst(), EXECUTION_TYPE_REAL, model)
    expect(view.view.editor.contents.peek()).toBe(before)
    await updateModelingState(createEmptyAst(), EXECUTION_TYPE_REAL, model, {
      skipErrorsOnMockExecution: true,
      isDeleting: true,
    })
    expect(view.view.editor.contents.peek().trim()).toBe('')
    expect(view.view.editor.undo()).toBe(true)
    expect(model.code).toBe(before)
  } finally {
    await view.dispose()
  }
})

it('does not overwrite a newer document when WASM resumes an AST rewrite', async () => {
  const view = await openMachineTestView()
  try {
    const { featureTree: model } = view.owner
    const rewrite = updateModelingState(model.ast, EXECUTION_TYPE_REAL, model, {
      skipErrorsOnMockExecution: true,
    })
    const newer = '@settings(kclVersion = 3.0)\nanswer = 123'
    model.source.updateCodeEditor(newer)
    await expect(rewrite).rejects.toThrow('The document changed')
    expect(view.view.editor.contents.peek()).toBe(newer)
  } finally {
    await view.dispose()
  }
})

it('keeps the last successful program during an incomplete edit and clears diagnostics after repair', async () => {
  const view = await openMachineTestView()
  try {
    const { results: model, source: editing } = view.owner
    const before = model.ast
    const source = model.code
    editing.updateCodeEditor(source + ' +')
    expect(model.ast).toBe(before)
    expect(model.hasParseErrors()).toBe(true)
    editing.updateCodeEditor(source)
    expect(model.hasParseErrors()).toBe(false)
  } finally {
    await view.dispose()
  }
})
