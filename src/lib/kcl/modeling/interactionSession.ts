import { serializeTransitions } from '@src/lib/kcl/serializeTransitions'
import type {
  ModelingCommand,
  ModelingCommands,
} from '@src/lib/kcl/modeling/commands'
import {
  batch,
  computed,
  type ReadonlySignal,
  signal,
} from '@preact/signals-core'
import type { ArtifactId } from '@src/lang/wasm'
import { LEGACY_SKETCH_MODE_REMOVED_MESSAGE } from '@src/lib/constants'
import type { SketchSolveInput } from '@src/lib/kcl/sketch/controller'
import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import { reportRejection } from '@src/lib/trap'
import type {
  PlaneVisibilityMap,
  Selections,
  SetSelections,
} from '@src/machines/modelingSharedTypes'
import type {
  EquipTool,
  SketchSourceChangedEvent,
  UpdateSketchOutcomeEvent,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import toast from 'react-hot-toast'

/**
 * What a caller can send to one Modeling view. A toolbar can ask to enter
 * a sketch, the viewport can supply the plane, and a tool can report a
 * change to the sketch source. ModelingCommand covers just the requests
 * that run an edit, Export or Make.
 *
 * “Machine” refers to the state transitions in this session. This is the
 * view’s input type and stays in use after the XState machine is removed.
 */
export type ModelingMachineEvent =
  | {
      type: 'Enter sketch'
      data?: {
        forceNewSketch?: boolean
        keepDefaultPlaneVisibility?: boolean
      }
    }
  | {
      type: 'Select sketch solve plane'
      data: ArtifactId
    }
  | {
      type: 'Edit sketch solve'
      data: { artifactId: ArtifactId }
    }
  | {
      type: 'Set selection'
      data: SetSelections
    }
  | { type: 'Cancel'; cleanup?: () => void }
  | { type: 'Exit sketch' }
  | ModelingCommand
  | { type: 'toggle non-visual constraints' }
  | {
      type: 'Center camera on selection'
    }
  | { type: 'Artifact graph populated' }
  | { type: 'Artifact graph emptied' }
  | {
      type: 'Toggle default plane visibility'
      planeId: string
      planeKey: keyof PlaneVisibilityMap
    }
  | {
      type: 'equip tool'
      data: { tool: EquipTool }
      keepSelection?: boolean
      forceEquip?: boolean
    }
  | { type: 'pick hovered tool' }
  | {
      type: 'Dimension' | 'construction'
      keepSelection?: boolean
    }
  | { type: 'unequip tool' }
  | UpdateSketchOutcomeEvent
  | SketchSourceChangedEvent
  | { type: 'delete selected' }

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
 * Operations the view supplies to the session. The session decides when to
 * start a sketch. The view knows how to move its camera, call the solver
 * and open the sketch with the result.
 */
export interface SessionActions {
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
  commands: ModelingCommands
  hasGeometry(): boolean
  select(
    current: Selections,
    event: Extract<ModelingMachineEvent, { type: 'Set selection' }>
  ): Selections
  sketchTarget(selection: Selections): 'existing' | 'legacy' | 'new'
  beginSketch(
    selection: Selections,
    event: Extract<ModelingMachineEvent, { type: 'Select sketch solve plane' }>,
    signal: AbortSignal
  ): Promise<SketchResult>
  editSketch(
    selection: Selections,
    event: Extract<
      ModelingMachineEvent,
      { type: 'Edit sketch solve' | 'Enter sketch' }
    >,
    signal: AbortSignal
  ): Promise<SketchResult>
  openSketch(
    result: SketchResult,
    finished: (owner: SketchHandle) => void
  ): SketchHandle
  exitSketch(source: SketchResult['newSketchSource']): Promise<void>
}

/**
 * The session also receives replies from work it started. Each reply
 * carries the operation or sketch that sent it. A late reply from a
 * canceled operation must never close a newer sketch or reset its tools.
 */
export type ControllerEvent =
  | ModelingMachineEvent
  | { type: 'sketch closed'; owner: SketchHandle }
  | {
      type: 'operation settled'
      owner: AbortController
      result?: SketchResult
      error?: unknown
    }

const sketchEvents = new Set([
  'Exit sketch',
  'equip tool',
  'pick hovered tool',
  'unequip tool',
  'Dimension',
  'construction',
  'toggle non-visual constraints',
  'delete selected',
  'sketch source changed',
  'update sketch outcome',
])
const sharedEvents = new Set([
  'Cancel',
  'Set selection',
  'Center camera on selection',
  'Toggle default plane visibility',
])

// Check the phase first. For example, Delete selection belongs to Modeling,
// while delete selected goes to the active sketch and acts on sketch entities.
function available(
  value: ModelingPhase,
  services: SessionActions,
  selectionRanges: Selections,
  type: string
) {
  if (value === 'stopped') return false
  if (sharedEvents.has(type)) return true
  if (value === 'pickingPlane') return type === 'Select sketch solve plane'
  if (value === 'sketching') return sketchEvents.has(type)
  if (!isModelingIdle(value)) return false
  switch (type) {
    case 'Artifact graph emptied':
      return value === 'idle'
    case 'Artifact graph populated':
      return value === 'showingPlanes'
    case 'Enter sketch':
    case 'Edit sketch solve':
      return true
    default:
      return services.commands.can(type, selectionRanges)
  }
}

/**
 * Follow Enter sketch through dispatch to see how the session works.
 * With no existing sketch selected, the view shows its planes and waits
 * for a pick. Picking a plane starts beginSketch. When it finishes, the
 * session opens the sketch and forwards tool input until the sketch closes.
 */
export function createInteractionSession(
  services: SessionActions,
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
  let newSketchSource: SketchResult['newSketchSource']
  let operation: AbortController | undefined
  const can = ({ type }: { type: string }) =>
    available(phase.peek(), services, selection.peek(), type)
  function setPlanes(visible: boolean) {
    services.controls.setPlanes(visible)
    visibility.value = { xy: visible, xz: visible, yz: visible }
  }
  function restore() {
    services.controls.restoreScene()
    setPlanes(false)
  }
  function dispatch(event: ControllerEvent | { type: 'stop' }) {
    const selectionRanges = selection.peek()
    const { controls } = services
    const child = sketch.peek()
    function idle(show = false) {
      sketch.value = undefined
      phase.value = show ? 'showingPlanes' : 'idle'
      controls.restoreScene()
      setPlanes(show)
      return
    }
    // Even two consecutive requests for the same command need distinct
    // owners. Cancel can stop waiting before the underlying work finishes.
    function run(
      value: ModelingPhase,
      work: (signal: AbortSignal) => Promise<SketchResult | undefined>
    ) {
      const owner = new AbortController()
      phase.value = value
      operation = owner
      const task = Effect.tryPromise({
        try: () => work(owner.signal),
        catch: (reason) => reason,
      })
      Effect.runPromiseExit(task, { signal: owner.signal })
        .then((exit) => {
          if (owner.signal.aborted) return
          if (Exit.isSuccess(exit))
            send({ type: 'operation settled', owner, result: exit.value })
          else
            send({
              type: 'operation settled',
              owner,
              error: Cause.squash(exit.cause),
            })
        })
        .catch(reportRejection)
      return
    }
    if (event.type === 'stop') {
      operation?.abort()
      child?.stop()
      phase.value = 'stopped'
      sketch.value = undefined
      operation = undefined
      return
    }
    if (event.type === 'sketch closed') {
      if (!child || child !== event.owner) return
      sketch.value = undefined
      return run('leavingSketch', async () => {
        await services.exitSketch(newSketchSource)
        newSketchSource = undefined
        return undefined
      })
    }
    if (event.type === 'operation settled') {
      if (operation !== event.owner) return
      operation = undefined
      if (event.result) {
        newSketchSource = event.result.newSketchSource
        controls.enterSketch()
        const owner = services.openSketch(event.result, (finished) =>
          send({ type: 'sketch closed', owner: finished })
        )
        sketch.value = owner
        phase.value = 'sketching'
        return
      }
      if ('error' in event) {
        if (event.error instanceof Error && phase.peek() !== 'output')
          toast.error(event.error.message)
        if (phase.peek() === 'animating to sketch solve mode') {
          controls.filter(true)
          phase.value = 'pickingPlane'
          return
        }
      }
      return idle()
    }
    if (!can(event)) return
    if (phase.peek() === 'showingPlanes' && !sharedEvents.has(event.type))
      controls.filter(false)
    if (services.commands.accepts(event)) {
      const command = services.commands.prepare(event, selectionRanges)
      return run(command.phase, async (signal) => {
        await command.run(signal)
        return undefined
      })
    }
    switch (event.type) {
      case 'Exit sketch':
        child?.send({ type: 'exit' })
        return
      case 'equip tool':
      case 'pick hovered tool':
      case 'unequip tool':
      case 'Dimension':
      case 'construction':
      case 'toggle non-visual constraints':
      case 'delete selected':
      case 'sketch source changed':
      case 'update sketch outcome':
        child?.send(event)
        return
      case 'Cancel': {
        if (child) {
          child.send({ type: 'escape' })
          return
        }
        if (phase.peek() === 'leavingSketch') return
        operation?.abort()
        operation = undefined
        const selecting = phase.peek() === 'pickingPlane'
        if (selecting) {
          setPlanes(false)
          controls.filter(false)
        }
        controls.stop()
        return idle(selecting && !services.hasGeometry())
      }
      case 'Artifact graph emptied':
      case 'Artifact graph populated': {
        const show = event.type === 'Artifact graph emptied'
        setPlanes(show)
        phase.value = show ? 'showingPlanes' : 'idle'
        return
      }
      case 'Set selection':
        selection.value = services.select(selectionRanges, event)
        return
      case 'Center camera on selection':
        controls.centerOnSelection()
        return
      case 'Toggle default plane visibility': {
        const visible = !visibility.peek()[event.planeKey]
        controls.setPlane(event.planeId, visible)
        visibility.value = {
          ...visibility.peek(),
          [event.planeKey]: visible,
        }
        return
      }
      case 'Enter sketch':
      case 'Edit sketch solve': {
        const target =
          event.type === 'Edit sketch solve'
            ? 'existing'
            : event.data?.forceNewSketch
              ? 'new'
              : services.sketchTarget(selectionRanges)
        if (target === 'legacy') {
          toast.error(LEGACY_SKETCH_MODE_REMOVED_MESSAGE, { duration: 5000 })
          return
        }
        controls.animate()
        if (target === 'existing')
          return run('animating to existing sketch solve', (signal) =>
            services.editSketch(selectionRanges, event, signal)
          )
        if (
          event.type === 'Enter sketch' &&
          !event.data?.keepDefaultPlaneVisibility
        )
          setPlanes(true)
        controls.filter(true)
        phase.value = 'pickingPlane'
        return
      }
      case 'Select sketch solve plane':
        setPlanes(false)
        controls.filter(false)
        return run('animating to sketch solve mode', (signal) =>
          services.beginSketch(selectionRanges, event, signal)
        )
    }
  }

  let started = false
  function send(event: ControllerEvent | { type: 'stop' }) {
    if (phase.peek() === 'stopped') return
    if (!started && event.type !== 'stop') {
      waiting.push(event)
      return
    }
    enqueue(() => {
      if (phase.peek() === 'stopped') return
      try {
        batch(() => dispatch(event))
      } catch (error) {
        batch(() => dispatch({ type: 'stop' }))
        reportError(error)
      }
    })
  }

  const enqueue = serializeTransitions()
  // Input can arrive while the view is still connecting its controls.
  // Only start() replays it. Closing an unopened view discards those requests.
  const waiting: ControllerEvent[] = []
  function start() {
    if (started || phase.peek() === 'stopped') return session
    started = true
    enqueue(() => {
      for (const event of waiting) send(event)
      waiting.length = 0
      batch(restore)
    })
    return session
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
    if (inSketch(phase.peek())) send({ type: 'Exit sketch' })
    else if (phase.peek() === 'pickingPlane') send({ type: 'Cancel' })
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
  const session = {
    exitSketch,
    settle,

    start,
    send: (event: ModelingMachineEvent) => send(event),
    stop: () => send({ type: 'stop' }),
    until,
    can,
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
  return session
}
export type ModelingSession = ReturnType<typeof createInteractionSession>
