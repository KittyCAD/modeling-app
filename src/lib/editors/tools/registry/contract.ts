import { editorDialogViewsFacet } from '@src/lib/editors/dialogs/registry/contract'
import type { EditorTool, Refactoring } from '@src/lib/editors/tools/tools'
import { inputs, observe } from '@src/registry/inputs'
import { Facet } from 'plankton'

/**
 * Keep all contributions so an Area can detect ambiguous tool IDs after
 * filtering by Area type. Registration order cannot resolve a conflict.
 */
export const editorTools = new Facet(
  'editor.tools',
  (items: readonly EditorTool[]) => items
)

/** Several tools can name the same planner. Each ID must resolve to one refactoring. */
export const editorRefactorings = new Facet(
  'editor.refactorings',
  (items: readonly Refactoring[]) => items
)

/** Keep open Areas aware of providers that appear, disappear or change during review. */
export const toolInputs = inputs({
  dialogViews: observe(editorDialogViewsFacet),
  tools: observe(editorTools),
  refactorings: observe(editorRefactorings),
})
