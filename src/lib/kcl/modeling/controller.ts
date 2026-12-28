import { computed, type ReadonlySignal, signal } from '@preact/signals-core'
import type { ArtifactId } from '@src/lang/wasm'
import type { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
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

export type ModelingMachineEvent =
  | {
      type: 'Enter sketch'
      data?: {
        forceNewSketch?: boolean
        keepDefaultPlaneVisibility?: boolean
      }
    }
  | { type: 'Sketch On Face' }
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
  | {
      type: 'Delete selection'
    }
  | { type: 'Sketch no face' }
  | { type: 'Cancel'; cleanup?: () => void }
  | { type: 'Exit sketch' }
  | { type: 'Export'; data: ModelingCommandSchema['Export'] }
  | {
      type: 'Boolean Subtract'
      data: ModelingCommandSchema['Boolean Subtract']
    }
  | {
      type: 'Boolean Union'
      data: ModelingCommandSchema['Boolean Union']
    }
  | {
      type: 'Boolean Intersect'
      data: ModelingCommandSchema['Boolean Intersect']
    }
  | {
      type: 'Boolean Split'
      data: ModelingCommandSchema['Boolean Split']
    }
  | {
      type: 'Pattern Circular 3D'
      data: ModelingCommandSchema['Pattern Circular 3D']
    }
  | {
      type: 'Pattern Linear 3D'
      data: ModelingCommandSchema['Pattern Linear 3D']
    }
  | { type: 'Make'; data: ModelingCommandSchema['Make'] }
  | { type: 'Named View'; data: ModelingCommandSchema['Named View'] }
  | { type: 'Extrude'; data?: ModelingCommandSchema['Extrude'] }
  | { type: 'Sweep'; data?: ModelingCommandSchema['Sweep'] }
  | { type: 'Loft'; data?: ModelingCommandSchema['Loft'] }
  | { type: 'Shell'; data?: ModelingCommandSchema['Shell'] }
  | { type: 'Hole'; data?: ModelingCommandSchema['Hole'] }
  | { type: 'Delete Face'; data?: ModelingCommandSchema['Delete Face'] }
  | { type: 'Revolve'; data?: ModelingCommandSchema['Revolve'] }
  | { type: 'Fillet'; data?: ModelingCommandSchema['Fillet'] }
  | { type: 'Chamfer'; data?: ModelingCommandSchema['Chamfer'] }
  | { type: 'Blend'; data?: ModelingCommandSchema['Blend'] }
  | { type: 'Offset plane'; data: ModelingCommandSchema['Offset plane'] }
  | { type: 'Helix'; data: ModelingCommandSchema['Helix'] }
  | { type: 'Helical Gear'; data?: ModelingCommandSchema['Helical Gear'] }
  | {
      type: 'Herringbone Gear'
      data?: ModelingCommandSchema['Herringbone Gear']
    }
  | { type: 'Spur Gear'; data?: ModelingCommandSchema['Spur Gear'] }
  | { type: 'Ring Gear'; data?: ModelingCommandSchema['Ring Gear'] }
  | { type: 'Zookeeper' }
  | { type: 'Prompt-to-edit'; data: ModelingCommandSchema['Prompt-to-edit'] }
  | {
      type: 'Delete selection'
      data: ModelingCommandSchema['Delete selection']
    }
  | { type: 'Appearance'; data: ModelingCommandSchema['Appearance'] }
  | { type: 'Delete'; data: ModelingCommandSchema['Delete'] }
  | { type: 'Translate'; data: ModelingCommandSchema['Translate'] }
  | { type: 'Rotate'; data: ModelingCommandSchema['Rotate'] }
  | { type: 'Scale'; data: ModelingCommandSchema['Scale'] }
  | { type: 'Mirror 3D'; data: ModelingCommandSchema['Mirror 3D'] }
  | { type: 'Clone'; data: ModelingCommandSchema['Clone'] }
  | {
      type: 'Hide'
      data: {
        objects: Selections
      }
    }
  | { type: 'GDT Flatness'; data: ModelingCommandSchema['GDT Flatness'] }
  | {
      type: 'GDT Straightness'
      data: ModelingCommandSchema['GDT Straightness']
    }
  | {
      type: 'GDT Circularity'
      data: ModelingCommandSchema['GDT Circularity']
    }
  | {
      type: 'GDT Cylindricity'
      data: ModelingCommandSchema['GDT Cylindricity']
    }
  | { type: 'GDT Datum'; data: ModelingCommandSchema['GDT Datum'] }
  | { type: 'GDT Position'; data: ModelingCommandSchema['GDT Position'] }
  | { type: 'GDT Profile'; data: ModelingCommandSchema['GDT Profile'] }
  | { type: 'GDT Distance'; data: ModelingCommandSchema['GDT Distance'] }
  | {
      type: 'GDT Perpendicularity'
      data: ModelingCommandSchema['GDT Perpendicularity']
    }
  | {
      type: 'GDT Angularity'
      data: ModelingCommandSchema['GDT Angularity']
    }
  | {
      type: 'GDT Concentricity'
      data: ModelingCommandSchema['GDT Concentricity']
    }
  | {
      type: 'GDT Symmetry'
      data: ModelingCommandSchema['GDT Symmetry']
    }
  | {
      type: 'GDT Runout'
      data: ModelingCommandSchema['GDT Runout']
    }
  | {
      type: 'GDT Parallelism'
      data: ModelingCommandSchema['GDT Parallelism']
    }
  | { type: 'GDT Annotation'; data: ModelingCommandSchema['GDT Annotation'] }
  | { type: 'GDT Note'; data: ModelingCommandSchema['GDT Note'] }
  | { type: 'Flip Surface'; data: ModelingCommandSchema['Flip Surface'] }
  | { type: 'Join Surfaces'; data: ModelingCommandSchema['Join Surfaces'] }
  | { type: 'toggle non-visual constraints' }
  | {
      type: 'Center camera on selection'
    }
  | { type: 'Artifact graph populated' }
  | { type: 'Artifact graph emptied' }
  | { type: 'Artifact graph initialized' }
  | {
      type: 'Toggle default plane visibility'
      planeId: string
      planeKey: keyof PlaneVisibilityMap
    }
  | {
      type: 'Save default plane visibility'
      planeId: string
      planeKey: keyof PlaneVisibilityMap
    }
  | {
      type: 'Restore default plane visibility'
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

/** Native sketch entry finishes before a view can start accepting sketch input. */
export interface SketchResult {
  plane: NonNullable<SketchSolveInput['initialSketchSolvePlane']>
  sketchSolveId: number
  initialSceneGraphDelta: SketchSolveInput['initialSceneGraphDelta']
  newSketchSource?: { path: string; before: string; empty: string }
}

type Busy =
  | 'Applying legacy codemod'
  | 'Applying Delete selection'
  | 'Applying hide'
  | 'Applying Prompt-to-edit'
  | 'Exporting'
  | 'Making'
  | 'animating to sketch solve mode'
  | 'animating to existing sketch solve'
export type ModelingPhase =
  | Busy
  | 'idle'
  | 'showingPlanes'
  | 'pickingPlane'
  | 'sketching'
  | 'leavingSketch'
  | 'stopped'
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
/** A view supplies its own scene and document operations. The session owns
 * selection, phase and cancellation, including callbacks from a closed sketch. */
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
  canExport(): boolean
  isCommandOpen(): boolean
  hasGeometry(): boolean
  isCodemod(type: string): type is keyof typeof modelingCommandCodemods
  applyCodemod(event: ModelingMachineEvent): Promise<unknown>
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
  exportModel(
    event: Extract<ModelingMachineEvent, { type: 'Export' }>,
    signal: AbortSignal
  ): Promise<unknown>
  makeModel(data: ModelingCommandSchema['Make']): Promise<unknown>
  hideGeometry(objects: Selections): Promise<unknown>
  deleteSelection(selection: Selections): Promise<unknown>
}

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
    case 'Export':
    case 'Make':
      return services.canExport()
    case 'Delete selection':
      return (
        !services.isCommandOpen() && selectionRanges.graphSelections.length > 0
      )
    case 'Enter sketch':
    case 'Edit sketch solve':
    case 'Hide':
    case 'Prompt-to-edit':
      return true
    default:
      return services.isCodemod(type)
  }
}

/** Each view owns its in-flight work. Only the operation or sketch that
 * started a transition may finish it. Consumers subscribe to individual facts. */
export function createModelingController(
  services: SessionActions,
  send: (event: ControllerEvent) => void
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
  function start() {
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
    function command(
      value: Busy,
      work: (signal: AbortSignal) => Promise<unknown>
    ) {
      return run(value, async (signal) => {
        await work(signal)
        return undefined
      })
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
        if (
          event.error instanceof Error &&
          phase.peek() !== 'Exporting' &&
          phase.peek() !== 'Making'
        )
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
    if (services.isCodemod(event.type)) {
      return command('Applying legacy codemod', () =>
        services.applyCodemod(event)
      )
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
      case 'Sketch On Face':
      case 'Sketch no face':
      case 'Zookeeper':
      case 'Artifact graph initialized':
      case 'Save default plane visibility':
      case 'Restore default plane visibility':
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
      case 'Export':
        return command('Exporting', (signal) =>
          services.exportModel(event, signal)
        )
      case 'Make':
        return command('Making', () => services.makeModel(event.data))
      case 'Hide':
        return command('Applying hide', () =>
          services.hideGeometry(event.data.objects)
        )
      case 'Delete selection':
        return command('Applying Delete selection', () =>
          services.deleteSelection(selectionRanges)
        )
      case 'Prompt-to-edit':
        return command('Applying Prompt-to-edit', async () => undefined)
    }
  }

  return {
    start,
    dispatch,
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
}
