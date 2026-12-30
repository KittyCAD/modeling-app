import type { EditorSelection, TransactionSpec } from '@codemirror/state'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { selectionV2Equals } from '@src/lang/queryAst'
import {
  planSelectionBatch,
  isEnginePrimitiveSelection,
  isEngineRegionSelection,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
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
  event,
}: {
  engineCommandManager: ConnectionManager
  selectionEditor: SelectionEditor
  selectionRanges: Selections
  event: Extract<ModelingMachineEvent, { type: 'Set selection' }>
}): Selections {
  const setSelections = event.data
  if (setSelections.selectionType === 'mirrorCodeMirrorSelections') {
    return setSelections.selection
  }

  let selections: Selections = {
    graphSelections: [],
    otherSelections: [],
  }
  if (setSelections.selectionType === 'singleCodeCursor') {
    const sel = setSelections.selection
    const isEmpty =
      !sel || (typeof sel === 'object' && !sel.entityRef && !sel.codeRef)
    if (isEmpty && selectionEditor.isShiftDown) {
      // if the user is holding shift, but they didn't select anything
      // don't nuke their other selections (frustrating to have one bad click ruin your
      // whole selection)
      selections = {
        graphSelections: selectionRanges.graphSelections || [],
        otherSelections: selectionRanges.otherSelections,
      }
    } else if (isEmpty && !selectionEditor.isShiftDown) {
      selections = {
        graphSelections: [],
        otherSelections: [],
      }
    } else if (!isEmpty && !selectionEditor.isShiftDown) {
      selections = {
        graphSelections: [sel],
        otherSelections: [],
      }
    } else if (!isEmpty && selectionEditor.isShiftDown) {
      // Handle Shift key – compare V2 to V2 via selectionV2Equals
      const newV2 = sel
      const current = selectionRanges.graphSelections || []
      const alreadySelected = current.some((s) => selectionV2Equals(s, newV2))
      const updatedSelectionsV2 = alreadySelected
        ? current.filter((s) => !selectionV2Equals(s, newV2))
        : [...current, newV2]
      selections = {
        graphSelections: updatedSelectionsV2,
        otherSelections: selectionRanges.otherSelections,
      }
    }

    const { engineEvents, codeMirrorSelection } = planSelectionBatch({
      selections,
      artifactGraph: selectionEditor.artifactGraph,
      code: selectionEditor.code,
      systemDeps: {
        engineCommandManager,
      },
    })
    if (codeMirrorSelection) {
      if (sel?.codeRef)
        selectionEditor.source.revealCodeSelection(codeMirrorSelection)
      selectionEditor.source.dispatch({
        selection: codeMirrorSelection,
        scrollIntoView:
          setSelections.scrollIntoView === undefined &&
          !!sel?.entityRef &&
          !!sel.codeRef?.range[1] &&
          selections.graphSelections.includes(sel),
        effects: setSelections.scrollIntoView
          ? [
              EditorView.scrollIntoView(codeMirrorSelection.ranges[0], {
                y: 'center',
              }),
            ]
          : [],
      })
    }

    if (engineEvents) {
      engineEvents.forEach((event) => {
        engineCommandManager.sendSceneCommand(event).catch(reportRejection)
      })
    }

    return selections
  }

  if (setSelections.selectionType === 'enginePrimitiveSelection') {
    const shouldDeselect = selectionRanges.otherSelections.some(
      (selection) =>
        isEnginePrimitiveSelection(selection) &&
        selection.entityId === setSelections.selection.entityId
    )

    const otherSelections = selectionEditor.isShiftDown
      ? shouldDeselect
        ? selectionRanges.otherSelections.filter(
            (selection) =>
              !(
                isEnginePrimitiveSelection(selection) &&
                selection.entityId === setSelections.selection.entityId
              )
          )
        : [...selectionRanges.otherSelections, setSelections.selection]
      : [setSelections.selection]

    const selections: Selections = {
      graphSelections: selectionEditor.isShiftDown
        ? selectionRanges.graphSelections
        : [],
      otherSelections,
    }
    const { engineEvents } = planSelectionBatch({
      selections,
      artifactGraph: selectionEditor.artifactGraph,
      code: selectionEditor.code,
      systemDeps: {
        engineCommandManager,
      },
    })

    engineEvents?.forEach((event) => {
      engineCommandManager.sendSceneCommand(event).catch(reportRejection)
    })

    return selections
  }

  if (setSelections.selectionType === 'engineRegionSelection') {
    const shouldDeselect = selectionRanges.otherSelections.some(
      (selection) =>
        isEngineRegionSelection(selection) &&
        selection.id === setSelections.selection.id
    )

    const otherSelections = selectionEditor.isShiftDown
      ? shouldDeselect
        ? selectionRanges.otherSelections.filter(
            (selection) =>
              !(
                isEngineRegionSelection(selection) &&
                selection.id === setSelections.selection.id
              )
          )
        : [...selectionRanges.otherSelections, setSelections.selection]
      : [setSelections.selection]

    const selections: Selections = {
      graphSelections: selectionEditor.isShiftDown
        ? selectionRanges.graphSelections
        : [],
      otherSelections,
    }
    const { engineEvents } = planSelectionBatch({
      selections,
      artifactGraph: selectionEditor.artifactGraph,
      code: selectionEditor.code,
      systemDeps: {
        engineCommandManager,
      },
    })

    engineEvents?.forEach((event) => {
      engineCommandManager.sendSceneCommand(event).catch(reportRejection)
    })

    return selections
  }

  if (
    setSelections.selectionType === 'axisSelection' ||
    setSelections.selectionType === 'defaultPlaneSelection'
  ) {
    if (selectionEditor.isShiftDown) {
      selections = {
        graphSelections: selectionRanges.graphSelections || [],
        otherSelections: [setSelections.selection],
      }
    } else {
      selections = {
        graphSelections: [],
        otherSelections: [setSelections.selection],
      }
    }

    if (setSelections.selectionType === 'defaultPlaneSelection') {
      const { engineEvents, codeMirrorSelection } = planSelectionBatch({
        selections,
        artifactGraph: selectionEditor.artifactGraph,
        code: selectionEditor.code,
        systemDeps: {
          engineCommandManager,
        },
      })

      selectionEditor.source.dispatch({
        selection: codeMirrorSelection,
      })

      engineEvents.forEach((event) => {
        engineCommandManager.sendSceneCommand(event).catch(reportRejection)
      })
    }

    return selections
  }

  if (setSelections.selectionType === 'completeSelection') {
    const codeMirrorSelection = selectionEditor.source.createEditorSelection(
      setSelections.selection
    )

    selectionEditor.source.dispatch({
      selection: codeMirrorSelection,
      effects: setSelections.scrollIntoView
        ? [
            EditorView.scrollIntoView(codeMirrorSelection.ranges[0], {
              y: 'center',
            }),
          ]
        : [],
    })

    // Select All supplies the full selection. Highlight it in the scene too.
    const { engineEvents } = planSelectionBatch({
      selections: setSelections.selection,
      artifactGraph: selectionEditor.artifactGraph,
      code: selectionEditor.code,
      systemDeps: {
        engineCommandManager,
      },
    })

    engineEvents.forEach((event) => {
      engineCommandManager.sendSceneCommand(event).catch(reportRejection)
    })

    return setSelections.selection
  }
  return selectionRanges
}
