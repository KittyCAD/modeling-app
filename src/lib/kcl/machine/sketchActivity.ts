import { signal } from '@preact/signals-core'
import type { modelingMachine } from '@src/machines/modelingMachine'
import type {
  SketchDrawingKind,
  SketchSolveContext,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import type { SnapshotFrom } from 'xstate'

type SketchEvent = { revision: number } & (
  | { event: 'entered' | 'exited'; sketch?: string }
  | { event: 'drew'; sketch?: string; shape: SketchDrawingKind }
)

export type SketchActivity = {
  mode: 'inactive' | 'selectingPlane' | 'editing' | 'exiting'
  sketch?: string
  tool?: string
  revision: number
  recent: readonly SketchEvent[]
}

/** Keep a short history for this view, including steps between two prompts. */
export function createSketchActivity() {
  const state = signal<SketchActivity>({
    mode: 'inactive',
    revision: 0,
    recent: [],
  })
  let lastDrawing: SketchSolveContext['lastDrawing']

  function observe(
    model: SnapshotFrom<typeof modelingMachine>,
    solve?: SketchSolveContext
  ) {
    const previous = state.peek()
    const editing =
      model.matches({ sketchSolveMode: 'active' }) || model.matches('Sketch')
    const mode = editing
      ? 'editing'
      : model.matches({ sketchSolveMode: 'exiting' })
        ? 'exiting'
        : model.matches('Sketch no face')
          ? 'selectingPlane'
          : 'inactive'
    const wasOpen = previous.mode === 'editing' || previous.mode === 'exiting'
    const object =
      solve?.sketchExecOutcome?.sceneGraphDelta.new_graph.objects[
        solve.sketchId
      ]
    const name =
      object?.kind.type === 'Sketch' ? object.label?.slice(0, 128) : undefined
    const sketch = mode === 'exiting' ? previous.sketch : name
    const tool = editing
      ? (model.context.sketchSolveToolName ?? undefined)
      : undefined
    const drawing = solve?.lastDrawing
    let { revision, recent } = previous
    if (editing && !wasOpen)
      recent = [...recent, { event: 'entered', sketch, revision: ++revision }]
    if (editing && drawing && drawing !== lastDrawing)
      recent = [
        ...recent,
        { event: 'drew', sketch, shape: drawing.kind, revision: ++revision },
      ]
    if (wasOpen && mode !== 'exiting' && !editing)
      recent = [
        ...recent,
        { event: 'exited', sketch: previous.sketch, revision: ++revision },
      ]
    lastDrawing = drawing
    if (
      previous.mode !== mode ||
      previous.sketch !== sketch ||
      previous.tool !== tool ||
      previous.recent !== recent
    )
      state.value = { mode, sketch, tool, revision, recent: recent.slice(-12) }
  }
  return { state, observe }
}
