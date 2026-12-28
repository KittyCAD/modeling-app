import { changeSelection } from '@src/lib/kcl/modeling/selectionChange'
import {
  exitSketch,
  type beginSketch,
  type editSketch,
} from '@src/lib/kcl/modeling/sketchLifecycle'
import {
  deleteSelection,
  hideGeometry,
} from '@src/lib/kcl/modeling/editCommands'
import { exportModel, makeModel } from '@src/lib/kcl/modeling/outputCommands'
import { tryEnterSketchOnDoubleClickFromScene } from '@src/lib/kcl/scene/activateEntity'
import toast from 'react-hot-toast'

import {
  dummyInitSketchGraphDelta,
  createModelingMachineInternalContext,
} from '@src/machines/modelingSharedContext'
import type {
  EnginePrimitiveSelection,
  ModelingMachineContext,
  ModelingMachineInput,
  MouseState,
  PlaneVisibilityMap,
  Selections,
  SetSelections,
  SketchDetails,
} from '@src/machines/modelingSharedTypes'
import {
  applyLegacyCodemod,
  isLegacyCodemod,
  isCodemodRequest,
} from '@src/lib/kcl/machine/legacyCodemods'
import { isLegacySketchSelected, resolveToCodeRef } from '@src/lang/queryAst'
import { getSketchBlockForArtifact } from '@src/lang/std/artifactGraph'
import type { ArtifactId } from '@src/lang/wasm'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import {
  LEGACY_SKETCH_MODE_REMOVED_MESSAGE,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import { toProjectRelativePath, webSafePathSplit } from '@src/lib/paths'
import { sanitizeProjectName } from '@src/lib/projectName'
import {
  getEngineTopologyFallbackNormalized,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'

import { isSketchBlockSelected } from '@src/machines/sketchSolve/sketchSolveImpl'
import type {
  EquipTool,
  UpdateSketchOutcomeEvent,
  SketchSourceChangedEvent,
} from '@src/machines/sketchSolve/sketchSolveImpl'

import * as Effect from 'effect/Effect'
import * as Cause from 'effect/Cause'
import * as Exit from 'effect/Exit'
import type {
  SketchSnapshot,
  SketchSolveInput,
} from '@src/lib/kcl/sketch/controller'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'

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
  | {
      type: 'Update sketch details'
      data: Partial<SketchDetails>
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
  | { type: 'Set mouse state'; data: MouseState }
  | { type: 'toggle non-visual constraints' }
  | {
      type: 'show non-visual constraints changed'
      data: { value: boolean }
    }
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
  | {
      type: 'sketch solve tool changed'
      data: { tool: EquipTool | null }
    }
  | { type: 'delete selected' }

function exportRequest(
  context: ModelingMachineContext,
  event: Extract<ModelingMachineEvent, { type: 'Export' }>
) {
  const project = context.projectRef?.current
  const currentFileName = context.kclManager.currentFileName ?? ''
  // start with the file name by default, eg. "other.kcl"
  let fileName = currentFileName
  if (currentFileName === PROJECT_ENTRYPOINT && project) {
    // currentFileName is "main.kcl"

    const projectRelativePath = toProjectRelativePath(
      project.path,
      context.kclManager.path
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
    kclManager: context.kclManager,
    rustContext: context.rustContext,
    defaultUnit: context.store.defaultUnit,
    fileName,
  }
}
function newSketchRequest(
  context: ModelingMachineContext,
  event: Extract<ModelingMachineEvent, { type: 'Select sketch solve plane' }>
) {
  const graphFaceSelection = context.selectionRanges.graphSelections.find(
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
    primitiveFaceReference = context.selectionRanges.otherSelections.find(
      (selection): selection is EnginePrimitiveSelection =>
        isEnginePrimitiveSelection(selection) &&
        selection.entityId === event.data &&
        selection.primitiveType === 'face'
    )
  }
  return {
    artifactOrPlaneId: event.data,
    primitiveFaceSelection: primitiveFaceReference,
    kclManager: context.kclManager,
    rustContext: context.rustContext,
    engineCommandManager: context.engineCommandManager,
    wasmInstance: context.wasmInstance,
    projectRef: context.projectRef,
  }
}
function existingSketchRequest(
  context: ModelingMachineContext,
  event: ModelingMachineEvent
) {
  if (event.type === 'Edit sketch solve') {
    return {
      artifactId: event.data.artifactId,
      kclManager: context.kclManager,
      rustContext: context.rustContext,
      engineCommandManager: context.engineCommandManager,
      projectRef: context.projectRef,
    }
  }
  if (event.type === 'Enter sketch') {
    // Get artifact ID from selection
    const firstResolved = context.selectionRanges.graphSelections[0]
      ? resolveToCodeRef(
          context.selectionRanges.graphSelections[0],
          context.kclManager.artifactGraph
        )
      : null
    const artifact = firstResolved?.artifact
    const sketchBlock = getSketchBlockForArtifact(
      artifact,
      context.kclManager.artifactGraph
    )
    if (sketchBlock?.id && !sketchBlock.visualEditingDisabled) {
      return {
        artifactId: sketchBlock.id,
        kclManager: context.kclManager,
        rustContext: context.rustContext,
        engineCommandManager: context.engineCommandManager,
        projectRef: context.projectRef,
      }
    }
  }
  return undefined
}

function restoreScene(context: ModelingMachineContext) {
  const camControls = context.kclManager.sceneInfra.camControls
  camControls.cancelSketchCameraTransition()
  camControls.enablePan = true
  camControls.enableRotate = true
  camControls.syncDirection = 'engineToClient'

  context.kclManager.sceneInfra.resetMouseListeners()
  const sceneInfra = context.kclManager.sceneInfra
  if (!sceneInfra) return
  sceneInfra.setCallbacks({
    onClick: (args) => {
      if (args?.mouseEvent?.detail === 2) {
        return tryEnterSketchOnDoubleClickFromScene(
          args,
          sceneInfra.renderer.domElement,
          {
            engineCommandManager: context.engineCommandManager,
            kclManager: context.kclManager,
            sceneInfra,
          }
        ).catch(reportRejection)
      }
    },
  })
}

function setPlanes(context: ModelingMachineContext, visible: boolean) {
  const model = context.kclManager
  const change = visible ? model.showPlanes() : model.hidePlanes()
  change.catch(reportRejection)
  context.defaultPlaneVisibility = { xy: visible, xz: visible, yz: visible }
}

export const sceneControls = {
  restoreScene,
  setPlanes,
  filter(context: ModelingMachineContext, face: boolean) {
    if (face)
      context.kclManager.setSelectionFilter(
        ['face', 'object'],
        context.wasmInstance
      )
    else context.kclManager.setSelectionFilterToDefault(context.wasmInstance)
  },
  stop(context: ModelingMachineContext) {
    context.kclManager.sceneInfra.stop()
  },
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
type Mode =
  | { idle: 'showPlanes' | 'hidePlanes' }
  | 'Sketch no face'
  | { sketchSolveMode: 'active' | 'exiting' }
  | Busy

/** A running sketch exposes selection snapshots to the toolbar and scene overlays. */
export interface SketchHandle {
  send(event: SketchSolveMachineEvent): void
  getSnapshot(): SketchSnapshot
  subscribe(observer: { next?: (snapshot: SketchSnapshot) => void }): {
    unsubscribe(): void
  }
  subscribe(listener: (snapshot: SketchSnapshot) => void): {
    unsubscribe(): void
  }
  stop(): void
}
export interface ModelingServices {
  controls: typeof sceneControls
  beginSketch: typeof beginSketch
  editSketch: typeof editSketch
  openSketch(
    input: SketchSolveInput,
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

/** Each invocation belongs to exactly one view. Only its owner may publish completion. */
export interface ModelingSnapshot {
  status: 'active' | 'stopped'
  error: undefined
  output: undefined
  context: ModelingMachineContext
  value: Mode
  children: { sketchSolveMachine?: SketchHandle }
  operation?: AbortController
  matches(value: Mode | 'idle' | 'sketchSolveMode'): boolean
  can(event: { type: string }): boolean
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
  'Set mouse state',
  'Update sketch details',
  'Center camera on selection',
  'Toggle default plane visibility',
  'sketch solve tool changed',
  'show non-visual constraints changed',
])
function available({ value, context, status }: ModelingSnapshot, type: string) {
  if (status !== 'active') return false
  if (sharedEvents.has(type)) return true
  if (value === 'Sketch no face') return type === 'Select sketch solve plane'
  if (typeof value === 'string') return false
  if ('sketchSolveMode' in value)
    return value.sketchSolveMode === 'active' && sketchEvents.has(type)
  switch (type) {
    case 'Artifact graph emptied':
      return value.idle === 'hidePlanes'
    case 'Artifact graph populated':
      return value.idle === 'showPlanes'
    case 'Export':
    case 'Make':
      return (
        !context.kclManager.hasErrors() &&
        context.kclManager.ast.body.length > 0
      )
    case 'Delete selection':
      return (
        context.commandBarActor.getSnapshot().matches('Closed') &&
        context.selectionRanges.graphSelections.length > 0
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

export function initialModeling(input: ModelingMachineInput): ModelingSnapshot {
  return {
    status: 'active',
    error: undefined,
    output: undefined,
    children: {},
    value: { idle: 'hidePlanes' },
    context: {
      ...createModelingMachineInternalContext(),
      ...input,
      store: { ...input.store },
    },
    matches(query) {
      const value = this.value
      if (typeof value === 'string') return value === query
      if (typeof query === 'string') return query in value
      return 'idle' in value
        ? 'idle' in query && value.idle === query.idle
        : 'sketchSolveMode' in query &&
            value.sketchSolveMode === query.sketchSolveMode
    },
    can(event) {
      return available(this, event.type)
    },
  }
}

export function startModeling(
  state: ModelingSnapshot,
  services: ModelingServices
) {
  services.controls.restoreScene(state.context)
  services.controls.setPlanes(state.context, false)
}

function resetSketch(context: ModelingMachineContext) {
  context.sketchDetails = null
  context.sketchEnginePathId = ''
  context.sketchPlaneId = ''
  context.sketchSolveToolName = null
  context.showNonVisualConstraints = false
  context.initialSceneGraphDelta = structuredClone(dummyInitSketchGraphDelta)
  context.sketchSolveInit = undefined
  context.sketchSolveId = undefined
  context.newSketchSource = undefined
}

export function updateModeling(
  previous: ModelingSnapshot,
  event: ControllerEvent | { type: 'stop' },
  send: (event: ControllerEvent) => void,
  services: ModelingServices
): ModelingSnapshot {
  const context = { ...previous.context }
  const state = { ...previous, context }
  const { kclManager: model, rustContext, wasmInstance } = context
  const { controls } = services
  const child = state.children.sketchSolveMachine
  function idle(show = false) {
    state.children = {}
    state.value = { idle: show ? 'showPlanes' : 'hidePlanes' }
    controls.restoreScene(context)
    controls.setPlanes(context, show)
    return state
  }
  function run(
    value: Mode,
    work: (signal: AbortSignal) => Promise<SketchResult | undefined>
  ) {
    const owner = new AbortController()
    state.value = value
    state.operation = owner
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
    return state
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
    state.operation?.abort()
    child?.stop()
    state.status = 'stopped'
    return state
  }
  if (event.type === 'sketch closed') {
    if (!child || child !== event.owner) return previous
    state.children = {}
    return run({ sketchSolveMode: 'exiting' }, async () => {
      await exitSketch({ input: { context } })
      return undefined
    })
  }
  if (event.type === 'operation settled') {
    if (state.operation !== event.owner) return previous
    state.operation = undefined
    if (event.result) {
      const { plane, sketchSolveId, initialSceneGraphDelta } = event.result
      context.sketchSolveInit = plane
      context.sketchSolveId = sketchSolveId
      context.newSketchSource = event.result.newSketchSource
      context.initialSceneGraphDelta = initialSceneGraphDelta
      const camera = model.sceneInfra.camControls
      camera.syncDirection = 'clientToEngine'
      camera.enableRotate = camera._setting_allowOrbitInSketchMode
      const owner = services.openSketch(
        {
          notify: send,
          sketchTools: context.sketchTools,
          initialSketchSolvePlane: plane,
          sketchId: sketchSolveId,
          initialSceneGraphDelta,
          kclManager: model,
        },
        (finished) => send({ type: 'sketch closed', owner: finished })
      )
      state.children = { sketchSolveMachine: owner }
      state.value = { sketchSolveMode: 'active' }
      return state
    }
    if ('error' in event) {
      if (
        event.error instanceof Error &&
        state.value !== 'Exporting' &&
        state.value !== 'Making'
      )
        toast.error(event.error.message)
      if (state.value === 'animating to sketch solve mode') {
        controls.filter(context, true)
        state.value = 'Sketch no face'
        return state
      }
    }
    if (state.matches('sketchSolveMode')) resetSketch(context)
    return idle()
  }
  if (!available(state, event.type)) return previous
  if (state.matches({ idle: 'showPlanes' }) && !sharedEvents.has(event.type))
    controls.filter(context, false)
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
      return previous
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
      return previous
    case 'Sketch On Face':
    case 'Sketch no face':
    case 'Zookeeper':
    case 'Artifact graph initialized':
    case 'Save default plane visibility':
    case 'Restore default plane visibility':
      return previous

    case 'Cancel': {
      if (child) {
        child.send({ type: 'escape' })
        return previous
      }
      if (state.matches({ sketchSolveMode: 'exiting' })) return previous
      state.operation?.abort()
      state.operation = undefined
      const selecting = state.value === 'Sketch no face'
      if (selecting) {
        controls.setPlanes(context, false)
        controls.filter(context, false)
      }
      resetSketch(context)
      controls.stop(context)
      return idle(selecting && model.artifactGraph.size === 0)
    }
    case 'Artifact graph emptied':
    case 'Artifact graph populated': {
      const show = event.type === 'Artifact graph emptied'
      controls.setPlanes(context, show)
      state.value = { idle: show ? 'showPlanes' : 'hidePlanes' }
      return state
    }
    case 'Set selection':
      Object.assign(context, changeSelection({ context, event }))
      return state
    case 'Set mouse state':
      context.mouseState = event.data
      return state
    case 'Update sketch details':
      if (context.sketchDetails)
        context.sketchDetails = { ...context.sketchDetails, ...event.data }
      return state
    case 'Center camera on selection':
      model.sceneInfra.camControls.centerOnSelection().catch(reportRejection)
      return previous
    case 'Toggle default plane visibility': {
      const visible = !context.defaultPlaneVisibility[event.planeKey]
      model.engineCommandManager
        .setPlaneHidden(event.planeId, !visible)
        .catch(reportRejection)
      context.defaultPlaneVisibility = {
        ...context.defaultPlaneVisibility,
        [event.planeKey]: visible,
      }
      return state
    }
    case 'sketch solve tool changed':
      context.sketchSolveToolName = event.data.tool
      return state
    case 'show non-visual constraints changed':
      context.showNonVisualConstraints = event.data.value
      return state
    case 'Enter sketch':
    case 'Edit sketch solve': {
      const existing =
        event.type === 'Edit sketch solve' ||
        (!event.data?.forceNewSketch &&
          isSketchBlockSelected(context.selectionRanges, model.artifactGraph))
      if (
        !existing &&
        event.type === 'Enter sketch' &&
        !event.data?.forceNewSketch &&
        isLegacySketchSelected(
          context.selectionRanges,
          model.ast,
          model.artifactGraph,
          wasmInstance
        )
      ) {
        toast.error(LEGACY_SKETCH_MODE_REMOVED_MESSAGE, { duration: 5000 })
        return previous
      }
      model.sceneInfra.animate()
      if (existing)
        return run('animating to existing sketch solve', (signal) =>
          services.editSketch({
            input: existingSketchRequest(context, event),
            signal,
          })
        )
      if (
        event.type === 'Enter sketch' &&
        !event.data?.keepDefaultPlaneVisibility
      )
        controls.setPlanes(context, true)
      controls.filter(context, true)
      state.value = 'Sketch no face'
      return state
    }
    case 'Select sketch solve plane':
      controls.setPlanes(context, false)
      controls.filter(context, false)
      return run('animating to sketch solve mode', (signal) =>
        services.beginSketch({
          input: newSketchRequest(context, event),
          signal,
        })
      )
    case 'Export':
      return command('Exporting', (signal) =>
        exportModel({ signal, input: exportRequest(context, event) })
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
            selectionRanges: context.selectionRanges,
            systemDeps: { kclManager: model, rustContext },
          },
        })
      )
    case 'Prompt-to-edit':
      return command('Applying Prompt-to-edit', async () => undefined)
  }
}
