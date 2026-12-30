import { effect } from '@preact/signals-core'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'
import { toastSketchSolveError } from '@src/machines/sketchSolve/sketchSolveErrors'
import {
  startSketchTool,
  type SketchCatalog,
  type SketchHost,
  type SketchSelection,
  type SketchInput,
  type SketchTool,
} from '@src/lib/kcl/sketch/workflow'
import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import { resolveSketchTool } from '@src/lib/kcl/registry/sketchTools'

// Escape belongs to the current drawing step. Dispose finishes the tool
// while its sketch is still editable. Interrupt invalidates the whole view.
export interface ActiveSketchTool {
  escape(): void
  constrain(
    input: Extract<SketchInput, { type: 'constrain draft segment' }>
  ): void
  dispose(): Promise<void>
  interrupt(): Promise<void>
}

interface Binding {
  deleteDraft: SketchHost['deleteDraft']
  input: {
    sceneInfra: SketchHost['sceneInfra']
    rustContext: SketchHost['rustContext']
    sketchId: number
    fileSettings: SketchHost['fileSettings']
    sketchTools?: SketchCatalog
    initialSelectionIds?: SketchSelection['initialSelectionIds']
    initialSelectionCoordinates?: SketchSelection['initialSelectionCoordinates']
    initialObjects?: SketchSelection['initialObjects']
    keepSelection?: boolean
  }
  snapping: Parameters<typeof scenePicks>[1]
  read: SketchSelection['read']
  publish: (event: SketchSolveMachineEvent) => void
}

/**
 * Connect the tool chosen by the sketch controller to the active view.
 * The controller supplies the current selection and receives edits. If the catalog
 * drops or replaces the running tool, let it discard its draft before it exits.
 */
export function activateSketchTool(
  { input, snapping, read, publish, deleteDraft }: Binding,
  tool: SketchTool,
  finish: (active: ActiveSketchTool) => void
): ActiveSketchTool {
  const { sceneInfra, sketchId, rustContext, sketchTools } = input
  const resolve = () => resolveSketchTool(tool.id, sketchTools?.value)
  const host: SketchHost = {
    sceneInfra,
    sketchId,
    rustContext,
    fileSettings: input.fileSettings,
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
    () => {
      // A tool may complete during activation, before its owner has published it.
      queueMicrotask(() => {
        stop()
        if (!disposing) finish(active)
      })
    }
  )
  let disposing = false
  const active: ActiveSketchTool = {
    escape: () => session.send({ type: 'escape' }),
    constrain: (input) => session.send(input),
    dispose() {
      disposing = true
      stop()
      return session.dispose()
    },
    interrupt() {
      disposing = true
      stop()
      return session.interrupt()
    },
  }
  const stop = effect(() => {
    if (resolve() !== tool) void session.dispose()
  })
  return active
}
