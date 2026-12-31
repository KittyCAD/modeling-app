import { serializeTransitions } from '@src/lib/kcl/serializeTransitions'
import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import {
  refreshSketchSolveScale,
  type EquipTool,
  type SketchSolveSelectionId,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { getCurrentSketchObjectsById } from '@src/machines/sketchSolve/sceneGraphUtils'
import {
  getSymmetricToolSelectionStep,
  type SymmetricToolSelectionStep,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  initialSketch,
  openSketch,
  handleSketchEvent,
  type SketchSnapshot,
  type SketchSolveInput,
} from '@src/lib/kcl/sketch/controller'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'

/**
 * The Modeling session holds this handle while a sketch is open. It can
 * forward tool input and read the selected sketch entities. The sketch
 * owns the active tool and any geometry the user is still drawing.
 */
export interface SketchHandle {
  readonly sketchId: number
  readonly activeTool: ReadonlySignal<EquipTool | null>
  readonly exiting: ReadonlySignal<boolean>
  readonly selectedIds: ReadonlySignal<readonly SketchSolveSelectionId[]>
  readonly symmetryStep: ReadonlySignal<SymmetricToolSelectionStep | null>
  selectAll(): void
  clearSelection(): void
  refreshScale(): void

  readonly snapshot: ReadonlySignal<SketchSnapshot>
  getSnapshot(): SketchSnapshot
  send(event: SketchSolveMachineEvent): void
  stop(): void
}

/** A tool can send another event while it is being equipped. Publish the current
 * transition first so those events always see the newly installed tool. */
export function startSketchSession(
  input: SketchSolveInput,
  finished?: (session: SketchHandle) => void
): SketchHandle {
  const snapshot = signal(initialSketch(input))
  type Event = SketchSolveMachineEvent | { type: 'stop' }
  const enqueue = serializeTransitions()
  function send(event: Event) {
    enqueue(() => {
      if (snapshot.peek().status !== 'active') return
      const next = handleSketchEvent(snapshot.peek(), event, session)
      snapshot.value = next
      // Pass the handle back so Modeling can tell which sketch finished.
      if (next.status === 'done') finished?.(session)
    })
  }

  const exiting = computed(
    () =>
      snapshot.value.matches('exiting with cleanup') ||
      snapshot.value.matches('exiting')
  )
  const activeTool = computed(() =>
    exiting.value ? null : snapshot.value.context.sketchSolveToolName
  )
  const selectedIds = computed(() => snapshot.value.context.selectedIds)
  const symmetryStep = computed(() => {
    if (activeTool.value !== 'symmetricConstraintTool') return null
    const objects =
      snapshot.value.context.sketchExecOutcome?.sceneGraphDelta.new_graph
        .objects
    if (!objects) return null
    return getSymmetricToolSelectionStep(
      selectedIds.value.filter((id): id is number => typeof id === 'number'),
      objects
    )
  })
  function replaceSelection(ids: number[]) {
    send({
      type: 'update selected ids',
      data: { selectedIds: ids, replaceExistingSelection: true },
    })
  }
  const session: SketchHandle = {
    sketchId: input.sketchId,
    exiting,
    activeTool,
    selectedIds,
    symmetryStep,
    refreshScale: () => refreshSketchSolveScale(snapshot.peek().context),
    clearSelection: () => replaceSelection([]),
    selectAll() {
      const { sketchExecOutcome, sketchId, draftEntities } =
        snapshot.peek().context
      const objects = getCurrentSketchObjectsById(
        sketchExecOutcome?.sceneGraphDelta.new_graph.objects ?? [],
        sketchId
      )
      const draft = new Set(draftEntities?.segmentIds)
      replaceSelection(
        objects.flatMap(({ kind, id }) =>
          kind.type === 'Segment' && !draft.has(id) ? [id] : []
        )
      )
    },
    snapshot,
    getSnapshot: () => snapshot.peek(),
    send,
    stop: () => send({ type: 'stop' }),
  }
  enqueue(() => openSketch(snapshot.peek(), session))
  return session
}
