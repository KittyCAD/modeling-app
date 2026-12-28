import { editorDialogViewsFacet } from '@src/lib/editors/dialogs/registry/contract'
import type { EditorTool, Refactoring } from '@src/lib/editors/tools/tools'
import { inputs, observe } from '@src/registry/inputs'
import { Facet } from 'plankton'

export const editorTools = new Facet(
  'editor.tools',
  (items: readonly EditorTool[]) => items
)
export const editorRefactorings = new Facet(
  'editor.refactorings',
  (items: readonly Refactoring[]) => items
)
export const toolInputs = inputs({
  dialogViews: observe(editorDialogViewsFacet),
  tools: observe(editorTools),
  refactorings: observe(editorRefactorings),
})
