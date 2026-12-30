import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'
import { getCursorSketchPathId } from '@src/lang/queryAst'
import { sketchButton } from '@src/lib/toolbar'

import type {
  ToolbarActions,
  ToolbarInputs,
  ToolbarModeName,
} from '@src/lib/toolbar'

export function toolbarMode(
  kind: ModelingSession['interaction']['value']
): ToolbarModeName {
  switch (kind) {
    case 'pickingPlane':
      return 'onlyCancel'
    case 'sketch':
      return 'sketchSolve'
    case 'modeling':
      return 'modeling'
  }
}

/** Commands stay bound to the originating view, including guarded plane input. */
export function toolbarActions(
  view: Pick<
    ModelingSession,
    'cancel' | 'exitSketch' | 'editSketch' | 'enterSketch'
  > & {
    sketch: {
      peek(): Pick<SketchHandle, 'send'> | undefined
    }
  },
  pickPlane: (id: string) => void
): ToolbarActions {
  return {
    cancel: view.cancel,
    exitSketch: () => void view.exitSketch(),
    editSketch: view.editSketch,
    enterSketch: () => view.enterSketch(),
    startSketch: (plane) => {
      view.enterSketch({
        forceNewSketch: true,
        ...(plane ? { keepDefaultPlaneVisibility: true } : {}),
      })
      if (plane) pickPlane(plane)
    },
    unequip: () => view.sketch.peek()?.send({ type: 'unequip tool' }),
    equip: (tool, keepSelection) =>
      view.sketch.peek()?.send({
        type: 'equip tool',
        data: { tool },
        ...(keepSelection ? { keepSelection } : {}),
      }),
    dimension: (keepSelection) =>
      view.sketch.peek()?.send({ type: 'Dimension', keepSelection }),
    construction: (keepSelection) =>
      view.sketch.peek()?.send({ type: 'construction', keepSelection }),
  }
}

export function toolbarInputs(
  session: Pick<
    ModelingSession,
    'interaction' | 'busy' | 'selection' | 'sketch' | 'activeTool'
  >,
  results: Pick<ModelingMachineInput['results'], 'ast' | 'artifactGraph'>,
  wasmInstance: ModelingMachineInput['wasmInstance'],
  actions: ToolbarActions,
  editorHasFocus: boolean,
  cursorSketch?: string
): ToolbarInputs {
  const mode = toolbarMode(session.interaction.value)
  const current = session.sketch.value
  const sketchSolveIsExiting = current?.exiting.value
  const symmetricToolPrompt = (() => {
    const selectionStep = current?.symmetryStep.value
    if (selectionStep === 'select-axis') {
      return 'Select a symmetry axis.'
    }

    if (selectionStep === 'select-pair') {
      return 'Select two points, lines, arcs, or circles to mirror.'
    }

    return null
  })()

  return {
    mode,
    actions,
    sketch: sketchButton(
      session.selection.value,
      results.artifactGraph,
      editorHasFocus,
      getCursorSketchPathId(
        session.selection.value,
        results.ast,
        results.artifactGraph,
        wasmInstance
      ),
      cursorSketch
    ),
    activeTool: session.activeTool.value,
    transitioning:
      mode === 'sketchSolve' && (session.busy.value || !!sketchSolveIsExiting),
    symmetricToolPrompt,
  }
}
