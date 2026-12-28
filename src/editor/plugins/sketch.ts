import { Compartment, type Extension, Transaction } from '@codemirror/state'
import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'
import { selectionDispatchedBySketchSolveAnnotation } from '@src/editor/plugins/sketchSelection'
import { topLevelRange } from '@src/lang/util'
import {
  updateSceneGraphFromDelta,
  updateSketchSceneGraphEffect,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import {
  type ModelingTransactions,
  onModelingUpdate,
} from '@src/lib/kcl/modeling/transactions'

export const sketchSceneGraphCompartment = new Compartment()

function sketchGraphExtension(
  onSelectionChange?: (ranges: SourceRange[]) => void
): Extension {
  const sketchSceneGraphListener = onModelingUpdate((vu) => {
    for (const tr of vu.transactions) {
      const effect = tr.effects.find((e) => e.is(updateSketchSceneGraphEffect))
      if (!effect) {
        continue
      }
      updateSceneGraphFromDelta(effect.value)
    }
  })
  const sketchSelectionListener = onModelingUpdate((vu) => {
    if (
      onSelectionChange &&
      vu.selectionSet &&
      // ignore selection changes that are part of a document edit, such as undo/redo
      !vu.docChanged &&
      // ignore selections dispatched by sketch solve itself to avoid a second refresh
      !vu.transactions.some((tr) =>
        tr.annotation(selectionDispatchedBySketchSolveAnnotation)
      )
    ) {
      onSelectionChange(
        vu.state.selection.ranges.map(({ from, to }) => topLevelRange(from, to))
      )
    }
  })
  return [sketchSceneGraphListener, sketchSelectionListener]
}

export function toggleSketchExtension(
  ev: Pick<ModelingTransactions, 'dispatch'>,
  active: boolean,
  onSelectionChange?: (ranges: SourceRange[]) => void
) {
  ev.dispatch({
    effects: sketchSceneGraphCompartment.reconfigure(
      active ? sketchGraphExtension(onSelectionChange) : []
    ),
    annotations: Transaction.addToHistory.of(false),
  })
}
