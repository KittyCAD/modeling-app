import { getPrimitiveEdgeSelections } from '@src/lang/modifyAst/edges'
import { removeEnginePrimitiveSelectionFromSelections } from '@src/lib/selections'
import { selectionV2Equals } from '@src/lang/queryAst'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import type { Selections } from '@src/machines/modelingSharedTypes'

/** A new Fillet or Chamfer consumes only the edges it used. Keep any
 * selection the user made while the command was running. */
export function selectionAfterCut(
  event: ModelingMachineEvent,
  before: Selections,
  current: Selections
) {
  if (
    before !== current ||
    (event.type !== 'Fillet' && event.type !== 'Chamfer')
  )
    return current
  const used = event.data?.selection
  if (!used || event.data?.nodeToEdit) return current
  const graphSelections = before.graphSelections.filter(
    (pick) =>
      pick.entityRef?.type !== 'edge' ||
      !used.graphSelections.some((edge) => selectionV2Equals(pick, edge))
  )
  return getPrimitiveEdgeSelections(used).reduce(
    removeEnginePrimitiveSelectionFromSelections,
    { ...before, graphSelections }
  )
}
