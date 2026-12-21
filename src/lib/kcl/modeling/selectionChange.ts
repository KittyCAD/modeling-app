import type { ModelingMachineEvent } from '@src/machines/modelingMachine'
import type {
  ModelingMachineContext,
  Selections,
} from '@src/machines/modelingSharedTypes'
import { selectionV2Equals } from '@src/lang/queryAst'
import {
  handleSelectionBatch,
  isEnginePrimitiveSelection,
  isEngineRegionSelection,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
import { EditorView } from 'codemirror'

/** Synchronize a selection across the editor, scene and engine for one view. */
export const changeSelection = ({
  context: {
    selectionRanges,
    sketchDetails,
    engineCommandManager,
    kclManager,
    wasmInstance,
  },
  event,
}: {
  context: ModelingMachineContext
  event: ModelingMachineEvent
}): Partial<ModelingMachineContext> => {
  const setSelections =
    ('data' in event &&
      typeof event.data === 'object' &&
      'selectionType' in event.data &&
      event.data) ||
    null
  if (!setSelections) return {}
  let selections: Selections = {
    graphSelections: [],
    otherSelections: [],
  }
  if (setSelections.selectionType === 'singleCodeCursor') {
    const sel = setSelections.selection
    const isEmpty =
      !sel || (typeof sel === 'object' && !sel.entityRef && !sel.codeRef)
    if (isEmpty && kclManager.isShiftDown) {
      // if the user is holding shift, but they didn't select anything
      // don't nuke their other selections (frustrating to have one bad click ruin your
      // whole selection)
      selections = {
        graphSelections: selectionRanges.graphSelections || [],
        otherSelections: selectionRanges.otherSelections,
      }
    } else if (isEmpty && !kclManager.isShiftDown) {
      selections = {
        graphSelections: [],
        otherSelections: [],
      }
    } else if (!isEmpty && !kclManager.isShiftDown) {
      selections = {
        graphSelections: [sel],
        otherSelections: [],
      }
    } else if (!isEmpty && kclManager.isShiftDown) {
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

    const { engineEvents, codeMirrorSelection, updateSceneObjectColors } =
      handleSelectionBatch({
        selections,
        artifactGraph: kclManager.artifactGraph,
        code: kclManager.code,
        ast: kclManager.ast,
        systemDeps: {
          engineCommandManager,
          sceneEntitiesManager: kclManager.sceneEntitiesManager,
          wasmInstance,
        },
      })
    if (codeMirrorSelection) {
      if (sel?.codeRef) kclManager.revealCodeSelection(codeMirrorSelection)
      kclManager.editorView.dispatch({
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

    // If there are engine commands that need sent off, send them
    // TODO: This should be handled outside of an action as its own
    // actor, so that the system state is more controlled.
    if (engineEvents) {
      engineEvents.forEach((event) => {
        engineCommandManager.sendSceneCommand(event).catch(reportRejection)
      })
    }
    updateSceneObjectColors()

    return {
      selectionRanges: selections,
    }
  }

  if (setSelections.selectionType === 'mirrorCodeMirrorSelections') {
    return {
      selectionRanges: setSelections.selection,
    }
  }

  if (setSelections.selectionType === 'enginePrimitiveSelection') {
    const shouldDeselect = selectionRanges.otherSelections.some(
      (selection) =>
        isEnginePrimitiveSelection(selection) &&
        selection.entityId === setSelections.selection.entityId
    )

    const otherSelections = kclManager.isShiftDown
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
      graphSelections: kclManager.isShiftDown
        ? selectionRanges.graphSelections
        : [],
      otherSelections,
    }
    const { engineEvents } = handleSelectionBatch({
      selections,
      artifactGraph: kclManager.artifactGraph,
      code: kclManager.code,
      ast: kclManager.ast,
      systemDeps: {
        engineCommandManager,
        sceneEntitiesManager: kclManager.sceneEntitiesManager,
        wasmInstance,
      },
    })

    // If there are engine commands that need sent off, send them
    // TODO: This should be handled outside of an action as its own
    // actor, so that the system state is more controlled.
    engineEvents?.forEach((event) => {
      engineCommandManager.sendSceneCommand(event).catch(reportRejection)
    })

    return {
      selectionRanges: selections,
    }
  }

  if (setSelections.selectionType === 'engineRegionSelection') {
    const shouldDeselect = selectionRanges.otherSelections.some(
      (selection) =>
        isEngineRegionSelection(selection) &&
        selection.id === setSelections.selection.id
    )

    const otherSelections = kclManager.isShiftDown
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
      graphSelections: kclManager.isShiftDown
        ? selectionRanges.graphSelections
        : [],
      otherSelections,
    }
    const { engineEvents } = handleSelectionBatch({
      selections,
      artifactGraph: kclManager.artifactGraph,
      code: kclManager.code,
      ast: kclManager.ast,
      systemDeps: {
        engineCommandManager,
        sceneEntitiesManager: kclManager.sceneEntitiesManager,
        wasmInstance,
      },
    })

    engineEvents?.forEach((event) => {
      engineCommandManager.sendSceneCommand(event).catch(reportRejection)
    })

    return {
      selectionRanges: selections,
    }
  }

  if (
    setSelections.selectionType === 'axisSelection' ||
    setSelections.selectionType === 'defaultPlaneSelection'
  ) {
    if (kclManager.isShiftDown) {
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
      const { engineEvents, codeMirrorSelection } = handleSelectionBatch({
        selections,
        artifactGraph: kclManager.artifactGraph,
        code: kclManager.code,
        ast: kclManager.ast,
        systemDeps: {
          engineCommandManager,
          sceneEntitiesManager: kclManager.sceneEntitiesManager,
          wasmInstance,
        },
      })

      kclManager.editorView.dispatch({
        selection: codeMirrorSelection,
      })

      engineEvents.forEach((event) => {
        engineCommandManager.sendSceneCommand(event).catch(reportRejection)
      })
    }

    return {
      selectionRanges: selections,
    }
  }

  if (setSelections.selectionType === 'completeSelection') {
    const codeMirrorSelection = kclManager.createEditorSelection(
      setSelections.selection
    )

    kclManager.editorView.dispatch({
      selection: codeMirrorSelection,
      effects: setSelections.scrollIntoView
        ? [
            EditorView.scrollIntoView(codeMirrorSelection.ranges[0], {
              y: 'center',
            }),
          ]
        : [],
    })

    // This turns the selection into blue, needed when selecting with ctrl+A
    const { engineEvents, updateSceneObjectColors } = handleSelectionBatch({
      selections: setSelections.selection,
      artifactGraph: kclManager.artifactGraph,
      code: kclManager.code,
      ast: kclManager.ast,
      systemDeps: {
        engineCommandManager,
        sceneEntitiesManager: kclManager.sceneEntitiesManager,
        wasmInstance,
      },
    })

    engineEvents.forEach((event) => {
      engineCommandManager.sendSceneCommand(event).catch(reportRejection)
    })
    updateSceneObjectColors()

    if (!sketchDetails)
      return {
        selectionRanges: setSelections.selection,
      }
    return {
      selectionRanges: setSelections.selection,
      sketchDetails: {
        ...sketchDetails,
        sketchEntryNodePath:
          setSelections.updatedSketchEntryNodePath ||
          sketchDetails?.sketchEntryNodePath ||
          [],
        sketchNodePaths:
          setSelections.updatedSketchNodePaths ||
          sketchDetails?.sketchNodePaths ||
          [],
        planeNodePath:
          setSelections.updatedPlaneNodePath ||
          sketchDetails?.planeNodePath ||
          [],
      },
    }
  }

  return {}
}
