import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'
import { getCursorSketchPathId } from '@src/lang/queryAst'
import { sketchButton } from '@src/lib/toolbar'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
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
type Send = (event: ModelingMachineEvent) => void

/** Commands stay bound to the originating view, including guarded plane input. */
export function toolbarActions(
  send: Send,
  pickPlane: (id: string) => void
): ToolbarActions {
  return {
    cancel: () => send({ type: 'Cancel' }),
    exitSketch: () => send({ type: 'Exit sketch' }),
    editSketch: (artifactId) =>
      send({ type: 'Edit sketch solve', data: { artifactId } }),
    enterSketch: () => send({ type: 'Enter sketch' }),
    startSketch: (plane) => {
      send({
        type: 'Enter sketch',
        data: {
          forceNewSketch: true,
          ...(plane ? { keepDefaultPlaneVisibility: true } : {}),
        },
      })
      if (plane) pickPlane(plane)
    },
    unequip: () => send({ type: 'unequip tool' }),
    equip: (tool, keepSelection) =>
      send({
        type: 'equip tool',
        data: { tool },
        ...(keepSelection ? { keepSelection } : {}),
      }),
    dimension: (keepSelection) => send({ type: 'Dimension', keepSelection }),
    construction: (keepSelection) =>
      send({ type: 'construction', keepSelection }),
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
