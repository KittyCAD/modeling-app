import { computed, type ReadonlySignal, signal } from '@preact/signals-core'
import { isLegacySketchSelected, resolveToCodeRef } from '@src/lang/queryAst'
import { getSketchBlockForArtifact } from '@src/lang/std/artifactGraph'
import type { ArtifactId } from '@src/lang/wasm'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import {
  LEGACY_SKETCH_MODE_REMOVED_MESSAGE,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import {
  applyLegacyCodemod,
  isCodemodRequest,
  isLegacyCodemod,
} from '@src/lib/kcl/machine/legacyCodemods'
import {
  deleteSelection,
  hideGeometry,
} from '@src/lib/kcl/modeling/editCommands'
import {
  type exportModel,
  makeModel,
} from '@src/lib/kcl/modeling/outputCommands'
import { changeSelection } from '@src/lib/kcl/modeling/selectionChange'
import {
  type beginSketch,
  type editSketch,
  exitSketch,
} from '@src/lib/kcl/modeling/sketchLifecycle'
import type { SketchSolveInput } from '@src/lib/kcl/sketch/controller'
import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import { toProjectRelativePath, webSafePathSplit } from '@src/lib/paths'
import { sanitizeProjectName } from '@src/lib/projectName'
import type { SelectionClickIntent } from '@src/lib/selectionClickBindings'
import {
  getEngineTopologyFallbackNormalized,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
import type {
  EnginePrimitiveSelection,
  ModelingMachineInput,
  PlaneVisibilityMap,
  Selections,
  SetSelections,
  Store,
} from '@src/machines/modelingSharedTypes'
import type {
  EquipTool,
  SketchSourceChangedEvent,
  UpdateSketchOutcomeEvent,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { isSketchBlockSelected } from '@src/machines/sketchSolve/sketchSolveImpl'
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
      click?: SelectionClickIntent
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

function exportRequest(
  context: ModelingMachineInput,
  event: Extract<ModelingMachineEvent, { type: 'Export' }>
) {
  const project = context.projectRef?.current
  const currentFileName = context.results.currentFileName ?? ''
  // start with the file name by default, eg. "other.kcl"
  let fileName = currentFileName
  if (currentFileName === PROJECT_ENTRYPOINT && project) {
    // currentFileName is "main.kcl"

    const projectRelativePath = toProjectRelativePath(
      project.path,
      context.results.path
    )
    if (projectRelativePath === PROJECT_ENTRYPOINT) {
      // root "main.kcl" -> use project title or directory name
      fileName = project.title?.trim() || project.name
    } else if (!projectRelativePath.startsWith('../')) {
      // "subfolder/main.kcl" -> export as "subfolder.gltf" (in case gltf format)
      fileName = webSafePathSplit(projectRelativePath).at(-2) || currentFileName
    }
  }
  fileName = fileName.replace(/\.kcl$/i, '') // remove trailing .kcl
  fileName = sanitizeProjectName(fileName, 'output') // remove slash, backslash
  let extension: string = event.data.type

  if (event.data.type === 'gltf' && event.data.storage === 'binary') {
    extension = 'glb'
  } else if (event.data.type === 'rhino') {
    extension = '3dm'
  }

  fileName += `.${extension}` // add file extension

  return {
    data: event.data,
    rustContext: context.rustContext,
    defaultUnit: context.store?.defaultUnit,
    fileName,
  }
}
function newSketchRequest(
  context: ModelingMachineInput,
  selectionRanges: Selections,
  event: Extract<ModelingMachineEvent, { type: 'Select sketch solve plane' }>
) {
  const graphFaceSelection = selectionRanges.graphSelections.find(
    (candidate) =>
      candidate.engineEntityId === event.data ||
      (candidate.entityRef?.type === 'face' &&
        candidate.entityRef.face_id === event.data)
  )
  const graphFaceTopology = graphFaceSelection
    ? getEngineTopologyFallbackNormalized(graphFaceSelection)
    : null
  let primitiveFaceReference: EnginePrimitiveSelection | undefined
  if (graphFaceSelection?.entityRef?.type === 'face' && graphFaceTopology) {
    primitiveFaceReference = {
      type: 'enginePrimitive',
      entityId:
        graphFaceSelection.engineEntityId ??
        graphFaceSelection.entityRef.face_id,
      parentEntityId: graphFaceTopology.parentId,
      primitiveIndex: graphFaceTopology.primitiveIndex,
      primitiveType: 'face',
    }
  } else {
    // Legacy selections store untagged generated faces separately.
    primitiveFaceReference = selectionRanges.otherSelections.find(
      (selection): selection is EnginePrimitiveSelection =>
        isEnginePrimitiveSelection(selection) &&
        selection.entityId === event.data &&
        selection.primitiveType === 'face'
    )
  }
  return {
    artifactOrPlaneId: event.data,
    primitiveFaceSelection: primitiveFaceReference,
    kclManager: context.sketchModel,
    rustContext: context.rustContext,
    engineCommandManager: context.engineCommandManager,
    wasmInstance: context.wasmInstance,
    projectRef: context.projectRef,
  }
}
function existingSketchRequest(
  context: ModelingMachineInput,
  selectionRanges: Selections,
  event: ModelingMachineEvent
) {
  if (event.type === 'Edit sketch solve') {
    return {
      artifactId: event.data.artifactId,
      kclManager: context.sketchModel,
      rustContext: context.rustContext,
      engineCommandManager: context.engineCommandManager,
      projectRef: context.projectRef,
    }
  }
  if (event.type === 'Enter sketch') {
    // Get artifact ID from selection
    const firstResolved = selectionRanges.graphSelections[0]
      ? resolveToCodeRef(
          selectionRanges.graphSelections[0],
          context.results.artifactGraph
        )
      : null
    const artifact = firstResolved?.artifact
    const sketchBlock = getSketchBlockForArtifact(
      artifact,
      context.results.artifactGraph
    )
    if (sketchBlock?.id && !sketchBlock.visualEditingDisabled) {
      return {
        artifactId: sketchBlock.id,
        kclManager: context.sketchModel,
        rustContext: context.rustContext,
        engineCommandManager: context.engineCommandManager,
        projectRef: context.projectRef,
      }
    }
  }
  return undefined
}

type SketchResult = Awaited<ReturnType<typeof beginSketch>>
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
export interface ModelingServices {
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
  exportModel(
    request: ReturnType<typeof exportRequest>,
    signal: AbortSignal
  ): ReturnType<typeof exportModel>
  beginSketch: typeof beginSketch
  editSketch: typeof editSketch
  openSketch(
    input: Pick<
      SketchSolveInput,
      | 'selectionKeymap'
      | 'sketchTools'
      | 'initialSketchSolvePlane'
      | 'sketchId'
      | 'initialSceneGraphDelta'
    >,
    finished: (owner: SketchHandle) => void
  ): SketchHandle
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
  context: ModelingMachineInput,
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
      return !context.results.hasErrors() && context.results.ast.body.length > 0
    case 'Delete selection':
      return (
        !context.isCommandOpen?.() && selectionRanges.graphSelections.length > 0
      )
    case 'Enter sketch':
    case 'Edit sketch solve':
    case 'Hide':
    case 'Prompt-to-edit':
      return true
    default:
      return isLegacyCodemod(type)
  }
}

/** Each view owns its in-flight work. Only the operation or sketch that
 * started a transition may finish it. Consumers subscribe to individual facts. */
export function createModelingController(
  context: ModelingMachineInput,
  services: ModelingServices,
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
    available(phase.peek(), context, selection.peek(), type)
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
    const { geometry: model, rustContext, wasmInstance } = context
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
        await exitSketch({ input: { context }, newSketchSource })
        newSketchSource = undefined
        return undefined
      })
    }
    if (event.type === 'operation settled') {
      if (operation !== event.owner) return
      operation = undefined
      if (event.result) {
        newSketchSource = event.result.newSketchSource
        const { plane, sketchSolveId, initialSceneGraphDelta } = event.result
        controls.enterSketch()
        const owner = services.openSketch(
          {
            selectionKeymap: context.selectionKeymap,
            sketchTools: context.sketchTools,
            initialSketchSolvePlane: plane,
            sketchId: sketchSolveId,
            initialSceneGraphDelta,
          },
          (finished) => send({ type: 'sketch closed', owner: finished })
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
    if (isCodemodRequest(event)) {
      return command('Applying legacy codemod', () =>
        applyLegacyCodemod({
          input: { event, kclManager: model, rustContext, wasmInstance },
        })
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
        return idle(selecting && model.artifactGraph.size === 0)
      }
      case 'Artifact graph emptied':
      case 'Artifact graph populated': {
        const show = event.type === 'Artifact graph emptied'
        setPlanes(show)
        phase.value = show ? 'showingPlanes' : 'idle'
        return
      }
      case 'Set selection':
        selection.value = changeSelection({
          selectionRanges,
          engineCommandManager: context.engineCommandManager,
          selectionEditor: context.selectionEditor,
          event,
        })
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
        const existing =
          event.type === 'Edit sketch solve' ||
          (!event.data?.forceNewSketch &&
            isSketchBlockSelected(selectionRanges, model.artifactGraph))
        if (
          !existing &&
          event.type === 'Enter sketch' &&
          !event.data?.forceNewSketch &&
          isLegacySketchSelected(
            selectionRanges,
            model.ast,
            model.artifactGraph,
            wasmInstance
          )
        ) {
          toast.error(LEGACY_SKETCH_MODE_REMOVED_MESSAGE, { duration: 5000 })
          return
        }
        controls.animate()
        if (existing)
          return run('animating to existing sketch solve', (signal) =>
            services.editSketch({
              input: existingSketchRequest(context, selectionRanges, event),
              signal,
            })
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
          services.beginSketch({
            input: newSketchRequest(context, selectionRanges, event),
            signal,
          })
        )
      case 'Export':
        return command('Exporting', (signal) =>
          services.exportModel(exportRequest(context, event), signal)
        )
      case 'Make':
        return command('Making', () =>
          makeModel({
            input: {
              ...event.data,
              rustContext,
              machineManager: context.machineManager,
            },
          })
        )
      case 'Hide':
        return command('Applying hide', () =>
          hideGeometry({
            input: {
              data: event.data,
              kclManager: model,
              rustContext,
              wasmInstance,
            },
          })
        )
      case 'Delete selection':
        return command('Applying Delete selection', () =>
          deleteSelection({
            input: {
              selectionRanges: selectionRanges,
              systemDeps: { kclManager: model, rustContext },
            },
          })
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

/** Dialog arguments read the selected geometry and the document they will edit. */
export type ModelingDialogContext = Pick<
  ModelingMachineInput,
  'fields' | 'results' | 'wasmInstance' | 'canExportSolidWorks'
> & {
  store: Store
  selectionRanges: Selections
  machineManager: Pick<ModelingMachineInput['machineManager'], 'machines'>
}
export type ModelingCommands = {
  id: string
  event: ModelingMachineEvent
  review: Pick<
    ModelingMachineInput,
    'geometry' | 'rustContext' | 'engineCommandManager'
  >
  context: ModelingDialogContext
}
