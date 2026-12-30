import type { EditorSelection, TransactionSpec } from '@codemirror/state'
import { selectionV2Equals } from '@src/lang/queryAst'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import {
  isEnginePrimitiveSelection,
  isEngineRegionSelection,
  planSelectionBatch,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
import type {
  Selections,
  SetSelections,
} from '@src/machines/modelingSharedTypes'
import { EditorView } from 'codemirror'

/** Map a pick in this view to the KCL that produced the selected geometry. */
export interface SelectionEditor {
  isShiftDown: boolean
  artifactGraph: ArtifactGraph
  code: string
  source: {
    revealCodeSelection(selection: EditorSelection): void
    createEditorSelection(selections: Selections): EditorSelection
    dispatch(spec: TransactionSpec): void
  }
}

/**
 * Return the selection the session should remember. A viewport pick can
 * also move the cursor in Code and highlight geometry in the scene. When
 * Code supplied the selection, the session only needs to remember it.
 */
export function changeSelection({
  selectionRanges,
  engineCommandManager,
  selectionEditor,
  setSelections,
}: {
  engineCommandManager: ConnectionManager
  selectionEditor: SelectionEditor
  selectionRanges: Selections
  setSelections: SetSelections
}): Selections {
  // Code already resolved the selection. Only viewport picks need to
  // consult the editor for modifier keys.
  if (setSelections.selectionType === 'mirrorCodeMirrorSelections') {
    return setSelections.selection
  }
  const selections = nextSelection(
    selectionRanges,
    setSelections,
    selectionEditor.isShiftDown
  )
  if (setSelections.selectionType === 'axisSelection') {
    return selections
  }

  const { source } = selectionEditor
  // Select All supplies its own cursor ranges. A viewport pick uses the
  // ranges computed from the geometry in the highlight batch below.
  if (setSelections.selectionType === 'completeSelection') {
    const selection = source.createEditorSelection(selections)
    source.dispatch({
      selection,
      effects: scrollEffects(selection, setSelections.scrollIntoView),
    })
  }

  const { engineEvents, codeMirrorSelection } = planSelectionBatch({
    selections,
    artifactGraph: selectionEditor.artifactGraph,
    code: selectionEditor.code,
    systemDeps: { engineCommandManager },
  })
  if (setSelections.selectionType === 'singleCodeCursor') {
    const sel = setSelections.selection
    if (sel?.codeRef) {
      source.revealCodeSelection(codeMirrorSelection)
    }
    source.dispatch({
      selection: codeMirrorSelection,
      scrollIntoView:
        setSelections.scrollIntoView === undefined &&
        !!sel?.entityRef &&
        !!sel.codeRef?.range[1] &&
        selections.graphSelections.includes(sel),
      effects: scrollEffects(codeMirrorSelection, setSelections.scrollIntoView),
    })
  } else if (setSelections.selectionType === 'defaultPlaneSelection') {
    source.dispatch({ selection: codeMirrorSelection })
  }

  for (const event of engineEvents) {
    engineCommandManager.sendSceneCommand(event).catch(reportRejection)
  }
  return selections
}

function scrollEffects(selection: EditorSelection, center?: boolean) {
  return center
    ? [EditorView.scrollIntoView(selection.ranges[0], { y: 'center' })]
    : []
}

function nextSelection(
  current: Selections,
  request: Exclude<
    SetSelections,
    { selectionType: 'mirrorCodeMirrorSelections' }
  >,
  shift: boolean
): Selections {
  switch (request.selectionType) {
    case 'completeSelection':
      return request.selection
    case 'singleCodeCursor': {
      const pick = request.selection
      // Missing the target while holding Shift should keep earlier picks.
      if (!pick?.entityRef && !pick?.codeRef) {
        return shift ? current : { graphSelections: [], otherSelections: [] }
      }
      if (!shift) {
        return { graphSelections: [pick], otherSelections: [] }
      }
      return {
        graphSelections: toggle(current.graphSelections, pick, (item) =>
          selectionV2Equals(item, pick)
        ),
        otherSelections: current.otherSelections,
      }
    }
    case 'axisSelection':
    case 'defaultPlaneSelection':
      return {
        graphSelections: shift ? current.graphSelections : [],
        otherSelections: [request.selection],
      }
    case 'enginePrimitiveSelection':
    case 'engineRegionSelection': {
      const pick = request.selection
      if (!shift) {
        return { graphSelections: [], otherSelections: [pick] }
      }
      return {
        graphSelections: current.graphSelections,
        otherSelections: toggle(current.otherSelections, pick, (item) =>
          pick.type === 'enginePrimitive'
            ? isEnginePrimitiveSelection(item) &&
              item.entityId === pick.entityId
            : isEngineRegionSelection(item) && item.id === pick.id
        ),
      }
    }
  }
}

function toggle<T>(
  current: T[],
  pick: T,
  matches: (candidate: T) => boolean
): T[] {
  const remaining = current.filter((item) => !matches(item))
  return remaining.length === current.length ? [...current, pick] : remaining
}
