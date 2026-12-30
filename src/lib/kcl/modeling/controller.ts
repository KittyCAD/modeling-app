import type { SelectionClickIntent } from '@src/lib/selectionClickBindings'
import { serializeTransitions } from '@src/lib/kcl/serializeTransitions'
import {
  batch,
  computed,
  type ReadonlySignal,
  signal,
} from '@preact/signals-core'
import type { ArtifactId } from '@src/lang/wasm'
import { LEGACY_SKETCH_MODE_REMOVED_MESSAGE } from '@src/lib/constants'
import type { SketchSolveInput } from '@src/lib/kcl/sketch/session'
import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import { reportRejection } from '@src/lib/trap'
import type {
  PlaneVisibilityMap,
  Selections,
  SetSelections,
} from '@src/machines/modelingSharedTypes'
import toast from 'react-hot-toast'

export interface SketchOptions {
  forceNewSketch?: boolean
  keepDefaultPlaneVisibility?: boolean
}

/**
 * The solver returns the plane and geometry needed to open the sketch.
 * For a new sketch, keep the original and empty source so leaving without
 * drawing anything can remove the empty sketch.
 */
export interface SketchResult {
  plane: NonNullable<SketchSolveInput['initialSketchSolvePlane']>
  sketchSolveId: number
  initialSceneGraphDelta: SketchSolveInput['initialSceneGraphDelta']
  newSketchSource?: { path: string; before: string; empty: string }
}

type Busy =
  | 'editing'
  | 'output'
  | 'animating to sketch solve mode'
  | 'animating to existing sketch solve'

/**
 * What this view is doing right now. Two views of the same document can
 * be in different phases. For example, one can be waiting for a plane
 * while the other is ready to run Extrude.
 */
export type ModelingPhase =
  | Busy
  | 'idle'
  | 'showingPlanes'
  | 'pickingPlane'
  | 'sketching'
  | 'leavingSketch'
  | 'stopped'

// Showing the default planes still allows commands. Waiting for the user
// to choose a sketch plane reserves the next pick for that sketch.
export function isModelingIdle(phase: ModelingPhase) {
  return phase === 'idle' || phase === 'showingPlanes'
}
export function inSketch(phase: ModelingPhase) {
  return phase === 'sketching' || phase === 'leavingSketch'
}

export function isSketchTransition(phase: ModelingPhase) {
  return (
    phase === 'animating to sketch solve mode' ||
    phase === 'animating to existing sketch solve' ||
    phase === 'leavingSketch'
  )
}
/** The sketch interaction begins before the camera finishes moving. */
export function interactionKind(phase: ModelingPhase) {
  if (phase === 'pickingPlane') return 'pickingPlane'
  return phase === 'sketching' || isSketchTransition(phase)
    ? 'sketch'
    : 'modeling'
}

/**
 * The controller decides when a sketch can start. The view supplies the
 * camera, solver and sketch operations needed to open it.
 */
export interface ControllerActions {
  controls: {
    restoreScene(): void
    setPlanes(visible: boolean): void
    setPlane(id: string, visible: boolean): void
    filter(face: boolean): void
    stop(): void
    animate(): void
    enterSketch(): void
    centerOnSelection(): void
  }
  hasGeometry(): boolean
  select(
    current: Selections,
    change: SetSelections,
    click?: SelectionClickIntent
  ): Selections
  sketchTarget(selection: Selections): 'existing' | 'legacy' | 'new'
  beginSketch(
    selection: Selections,
    plane: ArtifactId,
    signal: AbortSignal
  ): Promise<SketchResult>
  editSketch(
    selection: Selections,
    id: ArtifactId | undefined,
    signal: AbortSignal
  ): Promise<SketchResult>
  openSketch(
    result: SketchResult,
    finished: (owner: SketchHandle) => void
  ): SketchHandle
  exitSketch(source: SketchResult['newSketchSource']): Promise<void>
}

/** Each view can pick a plane, edit a sketch or run a command independently.
 * The Editor still owns the source shared by all views of the file. */
export function createModelingController(
  services: ControllerActions,
  reportError: (error: unknown) => void = reportRejection
) {
  const phase = signal<ModelingPhase>('idle')
  const selection = signal<Selections>({
    graphSelections: [],
    otherSelections: [],
  })
  const visibility = signal<PlaneVisibilityMap>({
    xy: true,
    xz: true,
    yz: true,
  })
  const sketch = signal<SketchHandle | undefined>(undefined)
  const { controls } = services
  const enqueue = serializeTransitions()
  const waiting: Array<() => void> = []
  let started = false
  let operation: AbortController | undefined

  function stop() {
    enqueue(() => {
      if (phase.peek() === 'stopped') return
      phase.value = 'stopped'
      for (const resume of waiting.splice(0)) resume()
      operation?.abort()
      sketch.peek()?.stop()
      sketch.value = undefined
    })
  }

  // Scene callbacks can run synchronously, even inside controls.setPlanes().
  // Finish publishing the picker before a nested cancel tears it down.
  function change(apply: () => void, skipped?: () => void) {
    if (phase.peek() === 'stopped') return skipped?.()
    if (!started) {
      waiting.push(() => change(apply, skipped))
      return
    }
    enqueue(() => {
      if (phase.peek() === 'stopped') return skipped?.()
      try {
        batch(apply)
      } catch (error) {
        skipped?.()
        stop()
        reportError(error)
      }
    })
  }

  function setPlanes(show: boolean) {
    controls.setPlanes(show)
    visibility.value = { xy: show, xz: show, yz: show }
  }

  function idle(show = false) {
    phase.value = show ? 'showingPlanes' : 'idle'
    controls.restoreScene()
    setPlanes(show)
  }

  function start() {
    if (!started && phase.peek() !== 'stopped') {
      started = true
      enqueue(() => {
        for (const resume of waiting.splice(0)) resume()
        batch(() => idle())
      })
    }
    return controller
  }

  function finishSketch(
    owner: SketchHandle,
    source: SketchResult['newSketchSource']
  ) {
    change(() => {
      if (sketch.peek() !== owner) return
      sketch.value = undefined
      void run('leavingSketch', () => services.exitSketch(source))
    })
  }

  // Cancel may release this view before the solver returns. Only the
  // operation that still owns the view may install a sketch or change phase.
  async function run(
    next: Busy | 'leavingSketch',
    work: (signal: AbortSignal) => Promise<SketchResult> | Promise<void>
  ) {
    const owner = new AbortController()
    operation = owner
    phase.value = next
    try {
      const result = await work(owner.signal)
      change(() => {
        if (operation !== owner) return
        operation = undefined
        if (!result) return idle()
        controls.enterSketch()
        sketch.value = services.openSketch(result, (finished) =>
          finishSketch(finished, result.newSketchSource)
        )
        phase.value = 'sketching'
      })
    } catch (error) {
      change(() => {
        if (operation !== owner) return
        operation = undefined
        if (error instanceof Error && next !== 'output')
          toast.error(error.message)
        if (next === 'animating to sketch solve mode') {
          controls.filter(true)
          phase.value = 'pickingPlane'
        } else idle()
      })
    }
  }

  // Commands supply the work. The view only needs to know how long its
  // model is in use and whether the command reports its own output errors.
  function perform(
    kind: 'editing' | 'output',
    work: (signal: AbortSignal) => Promise<unknown>
  ) {
    return new Promise<void>((resolve, reject) => {
      change(() => {
        if (!isModelingIdle(phase.peek())) return resolve()
        if (phase.peek() === 'showingPlanes') controls.filter(false)
        void run(kind, async (signal) => {
          await work(signal)
        }).then(resolve, reject)
      }, resolve)
    })
  }

  function enterSketch(options: SketchOptions = {}, id?: ArtifactId) {
    change(() => {
      if (!isModelingIdle(phase.peek())) return
      const selected = selection.peek()
      const target =
        id !== undefined
          ? 'existing'
          : options.forceNewSketch
            ? 'new'
            : services.sketchTarget(selected)
      if (target === 'legacy') {
        toast.error(LEGACY_SKETCH_MODE_REMOVED_MESSAGE, { duration: 5000 })
        return
      }
      if (phase.peek() === 'showingPlanes') controls.filter(false)
      controls.animate()
      if (target === 'existing') {
        void run('animating to existing sketch solve', (signal) =>
          services.editSketch(selected, id, signal)
        )
        return
      }
      if (!options.keepDefaultPlaneVisibility) setPlanes(true)
      controls.filter(true)
      phase.value = 'pickingPlane'
    })
  }

  function choosePlane(plane: ArtifactId) {
    change(() => {
      if (phase.peek() !== 'pickingPlane') return
      setPlanes(false)
      controls.filter(false)
      void run('animating to sketch solve mode', (signal) =>
        services.beginSketch(selection.peek(), plane, signal)
      )
    })
  }

  function cancel() {
    change(() => {
      const active = sketch.peek()
      if (active) return active.send({ type: 'escape' })
      if (phase.peek() === 'leavingSketch') return
      operation?.abort()
      operation = undefined
      const selecting = phase.peek() === 'pickingPlane'
      if (selecting) controls.filter(false)
      controls.stop()
      idle(selecting && !services.hasGeometry())
    })
  }

  function geometryChanged(populated: boolean) {
    change(() => {
      if (phase.peek() !== (populated ? 'showingPlanes' : 'idle')) return
      setPlanes(!populated)
      phase.value = populated ? 'idle' : 'showingPlanes'
    })
  }

  function togglePlane(id: string, key: keyof PlaneVisibilityMap) {
    change(() => {
      const visible = !visibility.peek()[key]
      controls.setPlane(id, visible)
      visibility.value = { ...visibility.peek(), [key]: visible }
    })
  }

  function until(predicate: (phase: ModelingPhase) => boolean) {
    const ready = (current: ModelingPhase) =>
      current === 'stopped' || predicate(current)
    if (ready(phase.peek())) return Promise.resolve()
    return new Promise<void>((resolve) => {
      // subscribe also delivers the current phase synchronously.
      let stop: (() => void) | undefined
      stop = phase.subscribe((current) => {
        if (stop && ready(current)) {
          stop()
          resolve()
        }
      })
    })
  }

  // Escape during a plane pick can cancel immediately. Once sketch entry
  // starts, wait for it to finish so the new sketch gets a chance to close.
  async function exitSketch() {
    await until((current) => !isSketchTransition(current))
    if (inSketch(phase.peek())) sketch.peek()?.send({ type: 'exit' })
    else if (phase.peek() === 'pickingPlane') cancel()
    else return
    await until(isModelingIdle)
  }

  // A closing view also needs to wait for edits and exports that still
  // use its model. Releasing the model first would strand that work.
  async function settle() {
    await until(
      (current) =>
        isModelingIdle(current) ||
        current === 'pickingPlane' ||
        inSketch(current)
    )
    await exitSketch()
  }
  const controller = {
    exitSketch,
    settle,

    start,
    enterSketch: (options?: SketchOptions) => enterSketch(options),
    editSketch: (id: ArtifactId) => enterSketch({}, id),
    choosePlane,
    cancel,
    togglePlane,
    geometryChanged,
    perform,
    centerOnSelection: () => change(() => controls.centerOnSelection()),
    select: (data: SetSelections, click?: SelectionClickIntent) =>
      change(() => {
        selection.value = services.select(selection.peek(), data, click)
      }),
    stop,
    until,
    phase: phase as ReadonlySignal<ModelingPhase>,
    interaction: computed(() => interactionKind(phase.value)),
    busy: computed(
      () =>
        !isModelingIdle(phase.value) &&
        phase.value !== 'sketching' &&
        phase.value !== 'pickingPlane'
    ),
    editsSketchSource: computed(
      () =>
        inSketch(phase.value) ||
        phase.value === 'animating to sketch solve mode'
    ),
    idle: computed(() => isModelingIdle(phase.value)),
    sketching: computed(() => inSketch(phase.value)),
    pickingPlane: computed(() => phase.value === 'pickingPlane'),
    selection: selection as ReadonlySignal<Selections>,
    visibility: visibility as ReadonlySignal<PlaneVisibilityMap>,
    activeTool: computed(() => sketch.value?.activeTool.value ?? null),
    sketch: sketch as ReadonlySignal<SketchHandle | undefined>,
  }
  return controller
}
