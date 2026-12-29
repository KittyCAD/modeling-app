import { effect } from '@preact/signals-core'
import type {
  ToolInput,
  SketchSolveMachineEvent,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import { startSketchTool, type SketchHost } from '@src/lib/kcl/sketch/workflow'
import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import { resolveSketchTool } from '@src/lib/kcl/registry/sketchTools'

interface Binding {
  deleteDraft: SketchHost['deleteDraft']
  input: ToolInput
  snapping: Parameters<typeof scenePicks>[1]
  read: NonNullable<SketchHost['selection']>['read']
  publish: (event: SketchSolveMachineEvent) => void
}

/**
 * Run one tool in the active sketch. Both the temporary XState adapter and
 * the sketch controller use this function to connect the tool to its view.
 *
 * The caller supplies the current selection and receives edits. If the catalog
 * drops or replaces the running tool, let it discard its draft before it exits.
 */
export function sketchWorkflow(
  { input, snapping, read, publish, deleteDraft }: Binding,
  finish: () => void
) {
  const { sceneInfra, sketchId, rustContext, sketchTools, toolId: id } = input
  const resolve = () => resolveSketchTool(id, sketchTools?.value)
  const tool = resolve()

  if (!tool) {
    toastSketchSolveError(new Error('Missing or ambiguous sketch tool: ' + id))
    finish()
    return
  }
  const host: SketchHost = {
    sceneInfra,
    sketchId,
    rustContext,
    fileSettings: input.kclManager.fileSettings,
    selection: {
      initialSelectionIds: input.initialSelectionIds ?? [],
      initialSelectionCoordinates: input.initialSelectionCoordinates ?? {},
      initialObjects: input.initialObjects ?? [],
      keepSelection: input.keepSelection ?? false,
      read,
      update: (data) => publish({ type: 'update selected ids', data }),
      hover: (hoveredId) =>
        publish({ type: 'update hovered id', data: { hoveredId } }),
    },
    publish: (edit, commit) =>
      publish({
        type: 'update sketch outcome',
        data: {
          sourceDelta: edit.kclSource,
          sceneGraphDelta: edit.sceneGraphDelta,
          writeToDisk: commit,
          checkpointId: edit.checkpointId,
          suppressExecOutcomeIssues: edit.suppressExecOutcomeIssues,
        },
      }),
    clearDraft: () => publish({ type: 'clear draft entities' }),
    deleteDraft,
    draft: (data) => publish({ type: 'set draft entities', data }),
    report: toastSketchSolveError,
  }
  const session = startSketchTool(
    tool,
    host,
    scenePicks(host, snapping),
    finish
  )

  const stop = effect(() => {
    if (resolve() !== tool) session.send({ type: 'unequip' })
  })
  return {
    send: (input: Parameters<typeof session.send>[0]) => session.send(input),
    dispose() {
      stop()
      return session.dispose()
    },
  }
}
