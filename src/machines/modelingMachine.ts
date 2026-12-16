import { tryEnterSketchOnDoubleClickFromScene } from '@src/lib/kcl/scene/activateEntity'
import toast from 'react-hot-toast'
import { type AnyActorRef, assign, fromPromise, setup } from 'xstate'

import {
  dummyInitSketchGraphDelta,
  createModelingMachineInternalContext,
} from '@src/machines/modelingSharedContext'
import type {
  DefaultPlane,
  EnginePrimitiveSelection,
  ExtrudeFacePlane,
  ModelingMachineContext,
  ModelingMachineInput,
  MouseState,
  OffsetPlane,
  PlaneVisibilityMap,
  SegmentOverlayPayload,
  Selections,
  SetSelections,
  SketchDetails,
  SketchTool,
} from '@src/machines/modelingSharedTypes'

import type {
  ApiObject,
  SceneGraphDelta,
  SketchCtor,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { Node } from '@rust/kcl-lib/bindings/Node'

import type { OutputFormat3d } from '@rust/kcl-lib/bindings/ModelingCmd'
import { enterSketchModeAndSyncCamera } from '@src/clientSideScene/CameraControls'
import { deleteSegmentsOrProfiles } from '@src/clientSideScene/deleteSegment'
import {
  SEGMENT_BODIES_PLUS_PROFILE_START,
  getParentGroup,
} from '@src/clientSideScene/sceneConstants'
import type { KclManager } from '@src/lang/KclManager'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import {
  deleteSelectionPromise,
  deletionErrorMessage,
} from '@src/lang/modifyAst/deleteSelection'
import { sketchBlockOnExtrudedFace } from '@src/lang/modifyAst/legacySketchFace'
import { createModelingCodemodActor } from '@src/lang/modifyAst/modelingCodemod'
import { addHide } from '@src/lang/modifyAst/transforms'
import {
  getNodeFromPath,
  resolveToCodeRef,
  selectionV2Equals,
} from '@src/lang/queryAst'
import {
  getFaceCodeRef,
  getSketchBlockArtifactForPathToNode,
  getSketchBlockForArtifact,
  isFaceFromLegacySketch,
} from '@src/lang/std/artifactGraph'
import { namedViewsForExport } from '@src/lang/std/kclNamedViews'
import type { Artifact, ArtifactId, PathToNode, Program } from '@src/lang/wasm'
import { errFromErrWithOutputs } from '@src/lang/wasm'
import type { MachineManager } from '@src/lib/MachineManager'
import { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { StepSchema } from '@src/lib/stepSchema'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  EXECUTION_TYPE_REAL,
  EXPORT_TOAST_MESSAGES,
  MAKE_TOAST_MESSAGES,
  PROJECT_ENTRYPOINT,
} from '@src/lib/constants'
import { exportMake } from '@src/lib/exportMake'
import { gatherKclProjectSource } from '@src/lib/kclProjectSource'
import { exportSave } from '@src/lib/exportSave'
import { toProjectRelativePath, webSafePathSplit } from '@src/lib/paths'
import { toPlaneName } from '@src/lib/planes'
import type { LegacyProjectMetadata } from '@src/lib/project'
import { sanitizeProjectName } from '@src/lib/projectName'
import type RustContext from '@src/lib/rustContext'
import {
  getDefaultSketchPlaneData,
  getOffsetSketchPlaneData,
  getPlaneDataFromSketchBlock,
  handleSelectionBatch,
  getEngineTopologyFallbackNormalized,
  isEnginePrimitiveSelection,
  isEngineRegionSelection,
  selectionBodyFace,
} from '@src/lib/selections'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { err, isErr, reject, reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import { isSketchBlockSelected } from '@src/machines/sketchSolve/sketchSolveImpl'
import type {
  EquipTool,
  UpdateSketchOutcomeEvent,
  SketchSourceChangedEvent,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import { sendToActorIfActive } from '@src/machines/sketchSolve/sketchSolveImpl'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { EditorView } from 'codemirror'

function sourceRangesEqual(
  a: [number, number, number],
  b: [number, number, number]
) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
}

function sourceRangeForPath(
  ast: Node<Program>,
  pathToNode: PathToNode,
  wasmInstance: ModuleType
): [number, number, number] | Error {
  const nodeResult = getNodeFromPath<any>(ast, pathToNode, wasmInstance)
  if (err(nodeResult)) return nodeResult
  const { node } = nodeResult
  return [node.start, node.end, node.moduleId]
}

function findSceneObjectForPlaneSelection(
  sceneGraphObjects: ApiObject[],
  plane: DefaultPlane | OffsetPlane | ExtrudeFacePlane,
  program: Node<Program>,
  wasmInstance: ModuleType
): ApiObject | undefined {
  const selectedArtifactId =
    plane.type === 'extrudeFace' ? plane.faceId : plane.planeId
  const selectedByArtifactId = sceneGraphObjects.find(
    (object) => object.artifact_id === selectedArtifactId
  )
  if (selectedByArtifactId) return selectedByArtifactId

  if (plane.type !== 'extrudeFace') return undefined

  const sweepRange = sourceRangeForPath(
    program,
    plane.extrudePathToNode,
    wasmInstance
  )
  if (err(sweepRange)) return undefined

  if (plane.faceInfo.type === 'cap') {
    const capKind = plane.faceInfo.subType
    return sceneGraphObjects.find((object) => {
      if (object.kind.type !== 'Cap' || object.kind.kind !== capKind) {
        return false
      }
      return sourceRangesEqual(object.kind.source.sweep.range, sweepRange)
    })
  }

  const segmentRange = sourceRangeForPath(
    program,
    plane.sketchPathToNode,
    wasmInstance
  )
  if (err(segmentRange)) return undefined

  return sceneGraphObjects.find((object) => {
    if (object.kind.type !== 'Wall') {
      return false
    }

    return (
      sourceRangesEqual(object.kind.source.sweep.range, sweepRange) &&
      sourceRangesEqual(object.kind.source.segment.range, segmentRange)
    )
  })
}

/**
 * Aims the camera at a sketch solve plane before the sketch machine starts.
 * The engine does this itself when streaming; with the local renderer we have to.
 */
export async function positionLocalSketchSolveCamera(
  kclManager: KclManager,
  plane: DefaultPlane | OffsetPlane | ExtrudeFacePlane,
  signal?: AbortSignal
) {
  const { sceneEntitiesManager, sceneInfra } = kclManager
  // The camera is aimed at the sketch group, which the sketch machine only
  // orients once it starts.
  sceneEntitiesManager.initSketchSolveEntityOrientation(plane)
  await sceneInfra.camControls.transitionToSketch(
    sceneEntitiesManager.sketchSolveGroup,
    signal
  )
}

async function enterSketchSolveFromSketchBlockArtifact({
  sketchBlockArtifact,
  kclManager,
  rustContext,
  engineCommandManager,
  projectRef,
  wasmInstance,
  signal,
}: {
  sketchBlockArtifact: Extract<Artifact, { type: 'sketchBlock' }>
  kclManager: KclManager
  rustContext: RustContext
  engineCommandManager: ConnectionManager
  projectRef?: { current: LegacyProjectMetadata | undefined }
  wasmInstance: ModuleType
  signal?: AbortSignal
}): Promise<{
  plane: DefaultPlane | OffsetPlane | ExtrudeFacePlane
  sketchSolveId: number
  initialSceneGraphDelta: SceneGraphDelta
}> {
  if (sketchBlockArtifact.visualEditingDisabled) {
    return reject(new Error('This sketch can be edited in the code editor.'))
  }
  if (typeof sketchBlockArtifact.sketchId !== 'number') {
    const errorMessage = 'SketchBlock does not have a sketchId'
    toast.error(errorMessage)
    return reject(new Error(errorMessage))
  }

  const systemDeps = {
    sceneInfra: kclManager.sceneInfra,
    rustContext,
    sceneEntitiesManager: kclManager.sceneEntitiesManager,
    ast: kclManager.ast,
    execState: kclManager.execState,
    wasmInstance,
  }

  const planeData = await getPlaneDataFromSketchBlock(
    sketchBlockArtifact,
    kclManager.artifactGraph,
    systemDeps
  )
  if (!planeData) {
    const errorMessage = 'Could not determine plane/face information'
    toast.error(errorMessage)
    return reject(new Error(errorMessage))
  }

  const id =
    planeData.type === 'extrudeFace' ? planeData.faceId : planeData.planeId
  await enterSketchModeAndSyncCamera(
    engineCommandManager,
    id,
    kclManager.sceneInfra.camControls,
    planeData.type === 'extrudeFace'
  )
  if (engineCommandManager.geometryOnly) {
    await positionLocalSketchSolveCamera(kclManager, planeData, signal)
  }
  kclManager.sceneInfra.camControls.syncDirection = 'clientToEngine'

  const project = projectRef?.current
  if (!project && !kclManager.hasDocumentHost) {
    console.warn('No project available for editSketch call')
  }

  let editSketchResult:
    | {
        sceneGraphDelta: SceneGraphDelta
        checkpointId?: number | null
      }
    | undefined
  try {
    await rustContext.clearSketchCheckpoints()
    await rustContext.hackSetProgram(
      kclManager.ast,
      jsAppSettings(rustContext.settingsActor)
    )
    editSketchResult = await rustContext.editSketch(
      0,
      0,
      0,
      sketchBlockArtifact.sketchId
    )
    if (!editSketchResult) {
      const errorMessage = 'Failed to edit sketch'
      toast.error(errorMessage)
      return reject(new Error(errorMessage))
    }
    kclManager.updateCodeEditor(
      kclManager.code,
      {
        shouldAddToHistory: false,
        shouldWriteToDisk: false,
      },
      {
        sketchCheckpointId: editSketchResult.checkpointId ?? null,
      }
    )
  } catch (error) {
    console.error('Error calling editSketch:', error)
    return reject(
      error instanceof Error ? error : new Error('Failed to edit sketch')
    )
  }

  if (!editSketchResult) {
    const errorMessage = 'Failed to edit sketch'
    toast.error(errorMessage)
    return reject(new Error(errorMessage))
  }

  return {
    plane: planeData,
    sketchSolveId: sketchBlockArtifact.sketchId,
    initialSceneGraphDelta: editSketchResult.sceneGraphDelta,
  }
}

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
  | {
      type: 'Add start point' | 'Continue existing profile'
      data: {
        sketchNodePaths: PathToNode[]
        sketchEntryNodePath: PathToNode
      }
    }
  | { type: 'Close sketch' }
  | { type: 'Make segment horizontal' }
  | { type: 'Make segment vertical' }
  | { type: 'Constrain horizontal distance' }
  | { type: 'Constrain ABS X' }
  | { type: 'Constrain ABS Y' }
  | { type: 'Constrain vertical distance' }
  | { type: 'Constrain angle' }
  | { type: 'Constrain perpendicular distance' }
  | { type: 'Constrain horizontally align' }
  | { type: 'Constrain vertically align' }
  | { type: 'Constrain snap to X' }
  | { type: 'Constrain snap to Y' }
  | {
      type: 'Constrain length'
      data: ModelingCommandSchema['Constrain length']
    }
  | { type: 'Constrain equal length' }
  | { type: 'Constrain parallel' }
  | { type: 'Constrain remove constraints'; data?: PathToNode }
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
  | {
      type:
        | 'Add circle origin'
        | 'Add circle center'
        | 'Add center rectangle origin'
        | 'click in scene'
        | 'Add first point'
      data: [x: number, y: number]
    }
  | {
      type: 'Add second point'
      data: {
        p1: [x: number, y: number]
        p2: [x: number, y: number]
      }
    }
  | { type: 'Set mouse state'; data: MouseState }
  | { type: 'toggle non-visual constraints' }
  | {
      type: 'show non-visual constraints changed'
      data: { value: boolean }
    }
  | {
      type: 'Set Segment Overlays'
      data: SegmentOverlayPayload
    }
  | {
      type: 'Center camera on selection'
    }
  | {
      type: 'Delete segments'
      data: PathToNode[]
    }
  | {
      type: 'Constrain with named value'
      data: ModelingCommandSchema['Constrain with named value']
    }
  | {
      type: 'change tool'
      data: {
        tool: SketchTool
      }
    }
  | { type: 'Finish rectangle' }
  | { type: 'Finish center rectangle' }
  | { type: 'Finish circle' }
  | { type: 'Finish circle three point' }
  | { type: 'Finish arc' }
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

function getSketchSolveActor(self: AnyActorRef) {
  return self.getSnapshot().children.sketchSolveMachine
}

const NO_INPUT_PROVIDED_MESSAGE = 'No input provided'
const OVERLAY_TIMEOUT_MS = 1_000

export const modelingMachine = setup({
  types: {
    // We store everything in the input on context as well
    context: {} as ModelingMachineContext,
    events: {} as ModelingMachineEvent,
    input: {} as ModelingMachineInput,
  },
  guards: {
    'Artifact graph is empty': ({ context }) => {
      return context.kclManager.artifactGraph.size === 0
    },
    'Selection is sketchBlock': ({
      context: { selectionRanges, kclManager },
      event,
    }): boolean => {
      if (event.type !== 'Enter sketch') return false
      if (event.data?.forceNewSketch) return false
      return isSketchBlockSelected(selectionRanges, kclManager.artifactGraph)
    },
    'Has exportable geometry': ({ context: { kclManager } }) =>
      !kclManager.hasErrors() && kclManager.ast.body.length > 0,
    'has valid selection for deletion': ({ context }) => {
      const isCommandBarClosed =
        context.commandBarActor.getSnapshot().matches('Closed') ?? true
      if (!isCommandBarClosed) return false
      if (context.selectionRanges.graphSelections.length <= 0) return false
      return true
    },
  },
  // end guards
  actions: {
    toastError: ({ event }) => {
      if ('output' in event && event.output instanceof Error) {
        console.error(event.output)
        toast.error(event.output.message)
      } else if ('data' in event && event.data instanceof Error) {
        console.error(event.data)
        toast.error(event.data.message)
      } else if ('error' in event && event.error instanceof Error) {
        console.error(event.error)
        toast.error(event.error.message)
      }
    },
    'hide default planes': assign({
      defaultPlaneVisibility: ({ context }) => {
        context.kclManager.hidePlanes().catch(reportRejection)
        return { xy: false, xz: false, yz: false }
      },
    }),
    'reset sketch metadata': assign({
      sketchDetails: null,
      sketchEnginePathId: '',
      sketchPlaneId: '',
      showNonVisualConstraints: false,
      initialSceneGraphDelta: () => structuredClone(dummyInitSketchGraphDelta),
    }),
    'stop scene infra': ({ context }) => {
      context.kclManager.sceneInfra.stop()
    },

    'show default planes': assign({
      defaultPlaneVisibility: ({ context }) => {
        context.kclManager.showPlanes().catch(reportRejection)
        return { xy: true, xz: true, yz: true }
      },
    }),
    'show planes sketch no face': assign(({ event, context }) => {
      if (event.type !== 'Enter sketch') return {}
      if (event.data?.keepDefaultPlaneVisibility) {
        // When entering via right-click "Start sketch on selection", show planes only if not requested to keep current visibility
        return {}
      }
      context.kclManager.showPlanes().catch(reportRejection)
      return { defaultPlaneVisibility: { xy: true, xz: true, yz: true } }
    }),
    'reset client scene mouse handlers': ({ context }) => {
      // when not in sketch mode we don't need any mouse listeners
      // Orbit controls are always active though.
      context.kclManager.sceneInfra.resetMouseListeners()
    },
    'set modeling idle double-click callback': ({ context }) => {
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
    },
    'restore modeling camera controls': ({ context }) => {
      const camControls = context.kclManager.sceneInfra.camControls
      camControls.cancelSketchCameraTransition()
      camControls.enablePan = true
      camControls.enableRotate = true
      camControls.syncDirection = 'engineToClient'
    },
    'clientToEngine cam sync direction': ({ context }) => {
      context.kclManager.sceneInfra.camControls.syncDirection = 'clientToEngine'
    },
    'disable rotate for sketch solve mode': ({ context }) => {
      // Sketch solve currently has sync issues with engine and trouble translating world space to sketch space,
      // so block orbit input until those controls are synchronized.
      // When that is the case, the hidden setting "allow orbit in sketch mode" will be shown to users.
      context.kclManager.sceneInfra.camControls.enableRotate =
        context.kclManager.sceneInfra.camControls._setting_allowOrbitInSketchMode
    },
    /** TODO: this action is hiding unawaited asynchronous code */
    'set selection filter to faces only': ({ context }) => {
      context.kclManager.setSelectionFilter(
        ['face', 'object'],
        context.wasmInstance
      )
    },
    /** TODO: this action is hiding unawaited asynchronous code */
    'set selection filter to defaults': ({ context }) => {
      context.kclManager.setSelectionFilterToDefault(context.wasmInstance)
    },
    'Delete segments': ({
      context: {
        sketchDetails,
        kclManager,
        rustContext,
        kclManager: { sceneEntitiesManager, sceneInfra },
      },
      event,
    }) => {
      if (event.type !== 'Delete segments') return
      if (!sketchDetails || !event.data) return

      deleteSegmentsOrProfiles({
        pathToNodes: event.data,
        sketchDetails,
        dependencies: {
          kclManager,
          rustContext,
          sceneEntitiesManager,
          sceneInfra,
        },
      })
        .then(() => {
          return kclManager.updateEditorWithAstAndWriteToFile(
            kclManager.ast,
            undefined
          )
        })
        .catch((e) => {
          console.warn('error', e)
        })
    },
    'Set selection': assign(
      ({
        context: {
          selectionRanges,
          sketchDetails,
          engineCommandManager,
          kclManager,
          wasmInstance,
        },
        event,
      }) => {
        const setSelections =
          ('data' in event &&
            typeof event.data === 'object' &&
            'selectionType' in event.data &&
            event.data) ||
          null
        if (!setSelections) return {}
        let selections: Selections = {
          graphSelections: [],
          otherSelections: [],
        }
        if (setSelections.selectionType === 'singleCodeCursor') {
          const sel = setSelections.selection
          const isEmpty =
            !sel || (typeof sel === 'object' && !sel.entityRef && !sel.codeRef)
          if (isEmpty && kclManager.isShiftDown) {
            // if the user is holding shift, but they didn't select anything
            // don't nuke their other selections (frustrating to have one bad click ruin your
            // whole selection)
            selections = {
              graphSelections: selectionRanges.graphSelections || [],
              otherSelections: selectionRanges.otherSelections,
            }
          } else if (isEmpty && !kclManager.isShiftDown) {
            selections = {
              graphSelections: [],
              otherSelections: [],
            }
          } else if (!isEmpty && !kclManager.isShiftDown) {
            selections = {
              graphSelections: [sel],
              otherSelections: [],
            }
          } else if (!isEmpty && kclManager.isShiftDown) {
            // Handle Shift key – compare V2 to V2 via selectionV2Equals
            const newV2 = sel
            const current = selectionRanges.graphSelections || []
            const alreadySelected = current.some((s) =>
              selectionV2Equals(s, newV2)
            )
            const updatedSelectionsV2 = alreadySelected
              ? current.filter((s) => !selectionV2Equals(s, newV2))
              : [...current, newV2]
            selections = {
              graphSelections: updatedSelectionsV2,
              otherSelections: selectionRanges.otherSelections,
            }
          }

          const { engineEvents, codeMirrorSelection, updateSceneObjectColors } =
            handleSelectionBatch({
              selections,
              artifactGraph: kclManager.artifactGraph,
              code: kclManager.code,
              ast: kclManager.ast,
              systemDeps: {
                engineCommandManager,
                sceneEntitiesManager: kclManager.sceneEntitiesManager,
                wasmInstance,
              },
            })
          if (codeMirrorSelection) {
            kclManager.editorView.dispatch({
              selection: codeMirrorSelection,
              scrollIntoView:
                setSelections.scrollIntoView === undefined &&
                !!sel?.entityRef &&
                !!sel.codeRef?.range[1] &&
                selections.graphSelections.includes(sel),
              effects: setSelections.scrollIntoView
                ? [
                    EditorView.scrollIntoView(codeMirrorSelection.ranges[0], {
                      y: 'center',
                    }),
                  ]
                : [],
            })
          }

          // If there are engine commands that need sent off, send them
          // TODO: This should be handled outside of an action as its own
          // actor, so that the system state is more controlled.
          if (engineEvents) {
            engineEvents.forEach((event) => {
              engineCommandManager
                .sendSceneCommand(event)
                .catch(reportRejection)
            })
          }
          updateSceneObjectColors()

          return {
            selectionRanges: selections,
          }
        }

        if (setSelections.selectionType === 'mirrorCodeMirrorSelections') {
          return {
            selectionRanges: setSelections.selection,
          }
        }

        if (setSelections.selectionType === 'enginePrimitiveSelection') {
          const shouldDeselect = selectionRanges.otherSelections.some(
            (selection) =>
              isEnginePrimitiveSelection(selection) &&
              selection.entityId === setSelections.selection.entityId
          )

          const otherSelections = kclManager.isShiftDown
            ? shouldDeselect
              ? selectionRanges.otherSelections.filter(
                  (selection) =>
                    !(
                      isEnginePrimitiveSelection(selection) &&
                      selection.entityId === setSelections.selection.entityId
                    )
                )
              : [...selectionRanges.otherSelections, setSelections.selection]
            : [setSelections.selection]

          const selections: Selections = {
            graphSelections: kclManager.isShiftDown
              ? selectionRanges.graphSelections
              : [],
            otherSelections,
          }
          const { engineEvents } = handleSelectionBatch({
            selections,
            artifactGraph: kclManager.artifactGraph,
            code: kclManager.code,
            ast: kclManager.ast,
            systemDeps: {
              engineCommandManager,
              sceneEntitiesManager: kclManager.sceneEntitiesManager,
              wasmInstance,
            },
          })

          // If there are engine commands that need sent off, send them
          // TODO: This should be handled outside of an action as its own
          // actor, so that the system state is more controlled.
          engineEvents?.forEach((event) => {
            engineCommandManager.sendSceneCommand(event).catch(reportRejection)
          })

          return {
            selectionRanges: selections,
          }
        }

        if (setSelections.selectionType === 'engineRegionSelection') {
          const shouldDeselect = selectionRanges.otherSelections.some(
            (selection) =>
              isEngineRegionSelection(selection) &&
              selection.id === setSelections.selection.id
          )

          const otherSelections = kclManager.isShiftDown
            ? shouldDeselect
              ? selectionRanges.otherSelections.filter(
                  (selection) =>
                    !(
                      isEngineRegionSelection(selection) &&
                      selection.id === setSelections.selection.id
                    )
                )
              : [...selectionRanges.otherSelections, setSelections.selection]
            : [setSelections.selection]

          const selections: Selections = {
            graphSelections: kclManager.isShiftDown
              ? selectionRanges.graphSelections
              : [],
            otherSelections,
          }
          const { engineEvents } = handleSelectionBatch({
            selections,
            artifactGraph: kclManager.artifactGraph,
            code: kclManager.code,
            ast: kclManager.ast,
            systemDeps: {
              engineCommandManager,
              sceneEntitiesManager: kclManager.sceneEntitiesManager,
              wasmInstance,
            },
          })

          engineEvents?.forEach((event) => {
            engineCommandManager.sendSceneCommand(event).catch(reportRejection)
          })

          return {
            selectionRanges: selections,
          }
        }

        if (
          setSelections.selectionType === 'axisSelection' ||
          setSelections.selectionType === 'defaultPlaneSelection'
        ) {
          if (kclManager.isShiftDown) {
            selections = {
              graphSelections: selectionRanges.graphSelections || [],
              otherSelections: [setSelections.selection],
            }
          } else {
            selections = {
              graphSelections: [],
              otherSelections: [setSelections.selection],
            }
          }

          if (setSelections.selectionType === 'defaultPlaneSelection') {
            const { engineEvents, codeMirrorSelection } = handleSelectionBatch({
              selections,
              artifactGraph: kclManager.artifactGraph,
              code: kclManager.code,
              ast: kclManager.ast,
              systemDeps: {
                engineCommandManager,
                sceneEntitiesManager: kclManager.sceneEntitiesManager,
                wasmInstance,
              },
            })

            kclManager.editorView.dispatch({
              selection: codeMirrorSelection,
            })

            engineEvents.forEach((event) => {
              engineCommandManager
                .sendSceneCommand(event)
                .catch(reportRejection)
            })
          }

          return {
            selectionRanges: selections,
          }
        }

        if (setSelections.selectionType === 'completeSelection') {
          const codeMirrorSelection = kclManager.createEditorSelection(
            setSelections.selection
          )

          kclManager.editorView.dispatch({
            selection: codeMirrorSelection,
            effects: setSelections.scrollIntoView
              ? [
                  EditorView.scrollIntoView(codeMirrorSelection.ranges[0], {
                    y: 'center',
                  }),
                ]
              : [],
          })

          // This turns the selection into blue, needed when selecting with ctrl+A
          const { engineEvents, updateSceneObjectColors } =
            handleSelectionBatch({
              selections: setSelections.selection,
              artifactGraph: kclManager.artifactGraph,
              code: kclManager.code,
              ast: kclManager.ast,
              systemDeps: {
                engineCommandManager,
                sceneEntitiesManager: kclManager.sceneEntitiesManager,
                wasmInstance,
              },
            })

          engineEvents.forEach((event) => {
            engineCommandManager.sendSceneCommand(event).catch(reportRejection)
          })
          updateSceneObjectColors()

          if (!sketchDetails)
            return {
              selectionRanges: setSelections.selection,
            }
          return {
            selectionRanges: setSelections.selection,
            sketchDetails: {
              ...sketchDetails,
              sketchEntryNodePath:
                setSelections.updatedSketchEntryNodePath ||
                sketchDetails?.sketchEntryNodePath ||
                [],
              sketchNodePaths:
                setSelections.updatedSketchNodePaths ||
                sketchDetails?.sketchNodePaths ||
                [],
              planeNodePath:
                setSelections.updatedPlaneNodePath ||
                sketchDetails?.planeNodePath ||
                [],
            },
          }
        }

        return {}
      }
    ),
    'Set mouse state': assign(({ context, event, self }) => {
      if (event.type !== 'Set mouse state') return {}
      const nextSegmentHoverMap = () => {
        if (event.data.type === 'isHovering') {
          const parent = getParentGroup(
            event.data.on,
            SEGMENT_BODIES_PLUS_PROFILE_START
          )
          const pathToNode = parent?.userData?.pathToNode
          const pathToNodeString = JSON.stringify(pathToNode)
          if (!parent || !pathToNode) return context.segmentHoverMap
          if (context.segmentHoverMap[pathToNodeString] !== undefined)
            clearTimeout(context.segmentHoverMap[pathToNodeString])
          return {
            ...context.segmentHoverMap,
            [pathToNodeString]: 0,
          }
        } else if (
          event.data.type === 'idle' &&
          context.mouseState.type === 'isHovering'
        ) {
          const mouseOnParent = getParentGroup(
            context.mouseState.on,
            SEGMENT_BODIES_PLUS_PROFILE_START
          )
          if (!mouseOnParent || !mouseOnParent?.userData?.pathToNode)
            return context.segmentHoverMap
          const pathToNodeString = JSON.stringify(
            mouseOnParent?.userData?.pathToNode
          )
          const filePath = context.kclManager.path
          const projectPath = context.kclManager.systemDeps.projectPath.peek()
          // zds-performance-exception: feedback-lifetime -- Keep the visible toolbar reachable while the pointer crosses its 20px gap to the controls.
          const timeoutId = window.setTimeout(() => {
            const snapshot = self.getSnapshot()
            if (
              snapshot.status !== 'active' ||
              snapshot.context.kclManager.path !== filePath ||
              snapshot.context.kclManager.systemDeps.projectPath.peek() !==
                projectPath ||
              snapshot.context.segmentHoverMap[pathToNodeString] !== timeoutId
            )
              return
            self.send({
              type: 'Set mouse state',
              data: {
                type: 'timeoutEnd',
                pathToNodeString,
              },
            })
          }, OVERLAY_TIMEOUT_MS)
          return {
            ...context.segmentHoverMap,
            [pathToNodeString]: timeoutId,
          }
        } else if (event.data.type === 'timeoutEnd') {
          const copy = { ...context.segmentHoverMap }
          delete copy[event.data.pathToNodeString]
          return copy
        }
        return {}
      }
      return {
        mouseState: event.data,
        segmentHoverMap: nextSegmentHoverMap(),
      }
    }),
    'Set Segment Overlays': assign({
      segmentOverlays: ({ context: { segmentOverlays }, event }) => {
        if (event.type !== 'Set Segment Overlays') return {}
        if (event.data.type === 'set-many') {
          return {
            ...event.data.overlays,
          }
        }
        if (event.data.type === 'set-one')
          return {
            ...segmentOverlays,
            [event.data.pathToNodeString]: event.data.seg,
          }
        if (event.data.type === 'delete-one') {
          const copy = { ...segmentOverlays }
          delete copy[event.data.pathToNodeString]
          return copy
        }
        // data.type === 'clear'
        return {}
      },
    }),
    'Center camera on selection': ({ context: { kclManager } }) => {
      kclManager.sceneInfra.camControls
        .centerOnSelection()
        .catch(reportRejection)
    },
    'Set sketchDetails': assign(({ context: { sketchDetails }, event }) => {
      if (!sketchDetails) return {}
      if (event.type === 'Update sketch details') {
        return {
          sketchDetails: {
            ...sketchDetails,
            ...event.data,
          },
        }
      }
      return {}
    }),
    'Toggle default plane visibility': assign(({ context, event }) => {
      if (event.type !== 'Toggle default plane visibility') return {}

      const currentVisibilityMap = context.defaultPlaneVisibility
      const currentVisibility = currentVisibilityMap[event.planeKey]
      const newVisibility = !currentVisibility

      context.kclManager.engineCommandManager
        .setPlaneHidden(event.planeId, !newVisibility)
        .catch(reportRejection)

      return {
        defaultPlaneVisibility: {
          ...currentVisibilityMap,
          [event.planeKey]: newVisibility,
        },
      }
    }),
    // Saves the default plane visibility to be able to restore when going back from sketch mode
    'Save default plane visibility': assign(({ context, event }) => {
      return {
        savedDefaultPlaneVisibility: {
          ...context.defaultPlaneVisibility,
        },
      }
    }),
    'Restore default plane visibility': assign(({ context }) => {
      for (const planeKey of Object.keys(
        context.savedDefaultPlaneVisibility
      ) as (keyof PlaneVisibilityMap)[]) {
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        context.kclManager.setPlaneVisibilityByKey(
          planeKey,
          context.savedDefaultPlaneVisibility[planeKey]
        )
      }

      return {
        defaultPlaneVisibility: {
          ...context.defaultPlaneVisibility,
          ...context.savedDefaultPlaneVisibility,
        },
      }
    }),
    'forward exit to sketch solve if active': ({ self }) => {
      sendToActorIfActive(getSketchSolveActor(self), { type: 'exit' })
    },
    'forward escape to sketch solve if active': ({ self }) => {
      sendToActorIfActive(getSketchSolveActor(self), { type: 'escape' })
    },
    'forward event to sketch solve if active': ({ self, event }) => {
      sendToActorIfActive(getSketchSolveActor(self), event)
    },
  },
  // end actions
  actors: {
    sketchSolveMachine,
    sketchExit: fromPromise(
      async (args: { input: { context: ModelingMachineContext } }) => {
        const context = args.input.context
        const { store, engineCommandManager, kclManager } = context
        kclManager.sceneInfra.camControls.cancelSketchCameraTransition()
        const camControls = kclManager.sceneInfra.camControls
        try {
          camControls.syncDirection = 'clientToEngine'

          if (store.cameraProjection?.current === 'perspective') {
            await camControls.snapToPerspectiveBeforeHandingBackControlToEngine()
          } else {
            await camControls.disableSketchMode()
          }

          camControls.syncDirection = 'engineToClient'

          // TODO: Re-evaluate if this pause/play logic is needed.
          // TODO: Do I need this video element?
          store.videoElement?.pause()

          await kclManager
            .executeCode()
            .then(() => {
              if (
                !engineCommandManager.started &&
                engineCommandManager.connection?.websocket?.readyState ===
                  WebSocket.CLOSED
              )
                return

              store.videoElement?.play().catch((e: Error) => {
                console.warn('Video playing was prevented', e)
              })
            })
            .catch(reportRejection)
        } finally {
          kclManager.sceneEntitiesManager.tearDownSketch({ removeAxis: false })
          kclManager.sceneEntitiesManager.removeSketchGrid()
          camControls.enablePan = true
          camControls.enableRotate = true
          camControls.syncDirection = 'engineToClient'
          kclManager.sceneEntitiesManager.resetOverlays()
          kclManager.sceneInfra.stop()
        }
      }
    ),
    'animate-to-sketch-solve': fromPromise(
      async ({
        input,
        signal,
      }: {
        signal: AbortSignal
        input:
          | {
              artifactOrPlaneId: ArtifactId | undefined
              primitiveFaceSelection?: EnginePrimitiveSelection
              kclManager: KclManager
              rustContext: RustContext
              engineCommandManager: ConnectionManager
              wasmInstance: ModuleType
              projectRef?: { current: LegacyProjectMetadata | undefined }
            }
          | undefined
      }): Promise<{
        plane: DefaultPlane | OffsetPlane | ExtrudeFacePlane
        sketchSolveId: number
        initialSceneGraphDelta: SceneGraphDelta
      }> => {
        if (!input || !input.artifactOrPlaneId) {
          return reject(new Error('No artifact or plane ID provided.'))
        }
        const {
          artifactOrPlaneId,
          primitiveFaceSelection,
          kclManager,
          rustContext,
          engineCommandManager,
          wasmInstance,
          projectRef,
        } = input
        await rustContext.prepareForSketchInsertion()
        await kclManager.flushPendingEditorExecution()
        if (kclManager.hasParseErrors()) {
          return reject(
            new Error('Unable to enter sketch while KCL has parse errors.')
          )
        }
        let result: DefaultPlane | OffsetPlane | ExtrudeFacePlane | null = null
        const primitiveFace =
          primitiveFaceSelection?.parentEntityId === undefined
            ? null
            : {
                solidId: primitiveFaceSelection.parentEntityId,
                index: primitiveFaceSelection.primitiveIndex,
              }

        const defaultResult = getDefaultSketchPlaneData(artifactOrPlaneId, {
          sceneInfra: kclManager.sceneInfra,
          rustContext,
        })
        if (!err(defaultResult) && defaultResult) {
          result = defaultResult
        }

        // Look up the artifact from the artifact graph for getOffsetSketchPlaneData
        if (!result) {
          const artifact = kclManager.artifactGraph.get(artifactOrPlaneId)
          const offsetResult = await getOffsetSketchPlaneData(artifact, {
            sceneEntitiesManager: kclManager.sceneEntitiesManager,
            sceneInfra: kclManager.sceneInfra,
          })
          if (!isErr(offsetResult) && offsetResult) {
            result = offsetResult
          }
        }
        if (!result) {
          const sweepFaceSelected = await selectionBodyFace(
            artifactOrPlaneId,
            kclManager.artifactGraph,
            kclManager.astSignal.value,
            kclManager.execState,
            {
              wasmInstance,
              rustContext,
              sceneInfra: kclManager.sceneInfra,
              sceneEntitiesManager: kclManager.sceneEntitiesManager,
            }
          )
          if (sweepFaceSelected) {
            result = sweepFaceSelected
          }
        }
        if (!result && primitiveFaceSelection) {
          if (!primitiveFace) {
            return reject(
              new Error('Could not resolve the selected primitive face in KCL.')
            )
          }
          const faceInfo = await kclManager.sceneEntitiesManager.getFaceDetails(
            primitiveFaceSelection.entityId
          )
          if (!faceInfo?.origin || !faceInfo?.z_axis || !faceInfo?.y_axis) {
            return reject(
              new Error(
                'Could not get details for the selected primitive face.'
              )
            )
          }
          const { origin, z_axis, y_axis } = faceInfo
          result = {
            type: 'extrudeFace',
            faceId: primitiveFaceSelection.entityId,
            faceInfo: { type: 'primitiveFace' },
            position: [origin.x, origin.y, origin.z].map(
              (coordinate) =>
                coordinate / kclManager.sceneInfra.baseUnitMultiplier
            ) as [number, number, number],
            zAxis: [z_axis.x, z_axis.y, z_axis.z],
            yAxis: [y_axis.x, y_axis.y, y_axis.z],
            sketchPathToNode: [],
            extrudePathToNode: [],
          }
        }
        if (!result) {
          return reject(new Error('Please select a valid sketch plane.'))
        }

        const selectedFaceArtifact =
          result.type === 'extrudeFace'
            ? kclManager.artifactGraph.get(result.faceId)
            : undefined
        const faceRequiringSourceMaterialization: ExtrudeFacePlane | null =
          result.type === 'extrudeFace' &&
          (selectedFaceArtifact?.type === 'edgeCut' ||
            (result.faceInfo.type === 'wall' &&
              isFaceFromLegacySketch(result.faceId, kclManager.artifactGraph)))
            ? result
            : null

        if (faceRequiringSourceMaterialization) {
          // Edge-cut faces and legacy sketch V1 walls need a concrete Face
          // expression before the Rust frontend can create a sketch on them.
          const legacyFaceArtifact = kclManager.artifactGraph.get(
            faceRequiringSourceMaterialization.faceId
          )
          const legacyFaceCodeRef = legacyFaceArtifact
            ? getFaceCodeRef(legacyFaceArtifact)
            : null
          if (!legacyFaceArtifact || !legacyFaceCodeRef) {
            return reject(
              new Error('Could not resolve the selected legacy face.')
            )
          }

          const legacySketchBlock = sketchBlockOnExtrudedFace(
            kclManager.ast,
            {
              artifact: legacyFaceArtifact,
              entityRef: { type: 'face', face_id: legacyFaceArtifact.id },
              codeRef: legacyFaceCodeRef,
            },
            faceRequiringSourceMaterialization.sketchPathToNode,
            faceRequiringSourceMaterialization.extrudePathToNode,
            kclManager.artifactGraph,
            wasmInstance
          )
          if (err(legacySketchBlock)) {
            return reject(legacySketchBlock)
          }

          await updateModelingState(
            legacySketchBlock.modifiedAst,
            EXECUTION_TYPE_REAL,
            kclManager,
            {
              focusPath: [legacySketchBlock.pathToNode],
            }
          )

          const sketchBlockArtifact = getSketchBlockArtifactForPathToNode(
            legacySketchBlock.pathToNode,
            kclManager.artifactGraph
          )
          if (!sketchBlockArtifact) {
            return reject(
              new Error('Could not find the generated sketch block artifact.')
            )
          }

          return enterSketchSolveFromSketchBlockArtifact({
            sketchBlockArtifact,
            kclManager,
            rustContext,
            engineCommandManager,
            projectRef,
            wasmInstance,
            signal,
          })
        }

        // Call newSketch API
        const project = projectRef?.current
        // A view-owned native runtime has already opened its captured project.
        // The file route still requires its legacy project owner.
        if (!project && !kclManager.hasDocumentHost) {
          return reject(new Error('No active project to start a sketch in.'))
        }

        // Construct SketchCtor based on the result
        let sketchArgs: SketchCtor
        const setProgramOutcome = await rustContext.hackSetProgram(
          kclManager.ast,
          jsAppSettings(rustContext.settingsActor)
        )
        if (result.type === 'defaultPlane') {
          if (
            setProgramOutcome.type === 'ExecFailure' &&
            kclManager.errors.some(
              (error) =>
                error.kind === setProgramOutcome.error.error.kind &&
                error.msg === setProgramOutcome.error.error.details.msg
            )
          ) {
            return reject(errFromErrWithOutputs(setProgramOutcome.error))
          }
          sketchArgs = {
            on: { default: toPlaneName(result.plane) },
          }
        } else if (
          result.type === 'extrudeFace' &&
          result.faceInfo.type === 'primitiveFace' &&
          primitiveFace
        ) {
          if (setProgramOutcome.type !== 'Success') {
            return reject(
              new Error('Could not update SceneGraph before creating sketch.')
            )
          }

          sketchArgs = {
            on: { primitiveFace },
          }
        } else {
          if (setProgramOutcome.type !== 'Success') {
            return reject(
              new Error('Could not update SceneGraph before creating sketch.')
            )
          }

          const selectedSceneObject = findSceneObjectForPlaneSelection(
            setProgramOutcome.sceneGraph.objects,
            result,
            kclManager.ast,
            wasmInstance
          )

          if (!selectedSceneObject) {
            const selectedArtifactId =
              result.type === 'extrudeFace' ? result.faceId : result.planeId
            return reject(
              new Error(
                `Could not find SceneGraph object for artifact ${selectedArtifactId}.`
              )
            )
          }

          sketchArgs = {
            on: { object: selectedSceneObject.id },
          }
        }

        let newSketchResult
        try {
          await rustContext.clearSketchCheckpoints()
          newSketchResult = await rustContext.newSketch(
            0, // projectId - using 0 as placeholder
            0, // fileId - using 0 as placeholder
            0, // version - using 0 as placeholder
            sketchArgs
          )
        } catch (error) {
          await rustContext.hackSetProgram(
            kclManager.ast,
            jsAppSettings(rustContext.settingsActor)
          )
          return reject(
            error instanceof Error
              ? error
              : new Error('Failed to create sketch')
          )
        }

        const id =
          result.type === 'extrudeFace' ? result.faceId : result.planeId
        await enterSketchModeAndSyncCamera(
          engineCommandManager,
          id,
          kclManager.sceneInfra.camControls,
          result.type === 'extrudeFace'
        )
        if (engineCommandManager.geometryOnly) {
          await positionLocalSketchSolveCamera(kclManager, result, signal)
        }

        kclManager.sceneInfra.camControls.syncDirection = 'clientToEngine'
        kclManager.updateCodeEditor(
          newSketchResult.kclSource.text,
          {
            shouldAddToHistory: true,
          },
          {
            sketchCheckpointId: newSketchResult.checkpointId ?? null,
          }
        )

        return {
          plane: result,
          sketchSolveId: newSketchResult.sketchId,
          initialSceneGraphDelta: newSketchResult.sceneGraphDelta,
        }
      }
    ),
    'animate-to-existing-sketch-solve': fromPromise(
      async ({
        input,
        signal,
      }: {
        signal: AbortSignal
        input:
          | {
              artifactId: ArtifactId | undefined
              kclManager: KclManager
              rustContext: RustContext
              engineCommandManager: ConnectionManager
              projectRef?: { current: LegacyProjectMetadata | undefined }
            }
          | undefined
      }): Promise<{
        plane: DefaultPlane | OffsetPlane | ExtrudeFacePlane
        sketchSolveId: number
        initialSceneGraphDelta: SceneGraphDelta
      }> => {
        if (!input || !input.artifactId) {
          const errorMessage = 'No artifact ID provided'
          toast.error(errorMessage)
          return reject(new Error(errorMessage))
        }
        const {
          artifactId,
          kclManager,
          rustContext,
          engineCommandManager,
          projectRef,
        } = input
        const wasmInstance = await kclManager.wasmInstancePromise

        // Get the sketchBlock artifact from the artifact graph
        const artifact = kclManager.artifactGraph.get(artifactId)
        if (!artifact || artifact.type !== 'sketchBlock') {
          const errorMessage = 'Invalid sketchBlock artifact'
          toast.error(errorMessage)
          return reject(new Error(errorMessage))
        }

        return enterSketchSolveFromSketchBlockArtifact({
          sketchBlockArtifact: artifact,
          kclManager,
          rustContext,
          engineCommandManager,
          projectRef,
          wasmInstance,
          signal,
        })
      }
    ),
    'submit-prompt-edit': fromPromise(
      async ({}: { input: ModelingCommandSchema['Prompt-to-edit'] }) => {}
    ),

    /* Below are recent modeling codemods that are using updateModelinState,
     * trigger toastError on Error, and have the 'no kcl errors' guard yet */
    namedViewAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Named View'])
    ),
    extrudeAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Extrude)
    ),
    sweepAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Sweep)
    ),
    loftAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Loft)
    ),
    revolveAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Revolve)
    ),
    offsetPlaneAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Offset plane'])
    ),
    helixAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Helix)
    ),
    helicalGearAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Helical Gear'])
    ),
    herringboneGearAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Herringbone Gear'])
    ),
    spurGearAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Spur Gear'])
    ),
    ringGearAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Ring Gear'])
    ),
    shellAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Shell)
    ),
    deleteFaceAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Delete Face'])
    ),
    holeAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Hole)
    ),
    filletAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Fillet)
    ),
    chamferAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Chamfer)
    ),
    blendAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Blend)
    ),
    deleteSelectionAstMod: fromPromise(
      ({
        input: { selectionRanges, systemDeps },
      }: {
        input: {
          selectionRanges: Selections
          systemDeps: {
            kclManager: KclManager
            rustContext: RustContext
          }
        }
      }) => {
        return new Promise((resolve, reject) => {
          if (!selectionRanges) {
            reject(new Error(deletionErrorMessage))
            return
          }
          const firstResolved = selectionRanges.graphSelections[0]
            ? resolveToCodeRef(
                selectionRanges.graphSelections[0],
                systemDeps.kclManager.artifactGraph
              )
            : null
          const selection = firstResolved
          if (!selection) {
            reject(new Error(deletionErrorMessage))
            return
          }
          deleteSelectionPromise({ selection, systemDeps })
            .then((result) => {
              if (err(result)) {
                reject(result)
                return
              }
              resolve(result)
            })
            .catch(reject)
        })
      }
    ),
    appearanceAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Appearance)
    ),
    translateAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Translate)
    ),
    rotateAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Rotate)
    ),
    scaleAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Scale)
    ),
    cloneAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Clone)
    ),
    mirror3DAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Mirror 3D'])
    ),
    hideAstMod: fromPromise(
      async ({
        input,
      }: {
        input:
          | {
              data:
                | {
                    objects: Selections
                  }
                | undefined
              kclManager: KclManager
              rustContext: RustContext
              wasmInstance: ModuleType
            }
          | undefined
      }) => {
        if (!input || !input.data) {
          return Promise.reject(new Error(NO_INPUT_PROVIDED_MESSAGE))
        }
        const ast = input.kclManager.ast
        const artifactGraph = input.kclManager.artifactGraph
        const result = addHide({
          ...input.data,
          ast,
          artifactGraph,
          wasmInstance: input.wasmInstance,
        })
        if (err(result)) {
          return Promise.reject(result)
        }
        await updateModelingState(
          result.modifiedAst,
          EXECUTION_TYPE_REAL,
          input.kclManager
        )
      }
    ),
    deleteAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods.Delete)
    ),
    gdtFlatnessAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Flatness'])
    ),
    gdtStraightnessAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Straightness'])
    ),
    gdtCircularityAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Circularity'])
    ),
    gdtCylindricityAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Cylindricity'])
    ),
    gdtDatumAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Datum'])
    ),
    gdtProfileAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Profile'])
    ),
    gdtPositionAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Position'])
    ),
    gdtDistanceAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Distance'])
    ),
    gdtPerpendicularityAstMod: fromPromise(
      createModelingCodemodActor(
        modelingCommandCodemods['GDT Perpendicularity']
      )
    ),
    gdtAngularityAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Angularity'])
    ),
    gdtConcentricityAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Concentricity'])
    ),
    gdtSymmetryAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Symmetry'])
    ),
    gdtRunoutAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Runout'])
    ),
    gdtParallelismAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Parallelism'])
    ),
    gdtAnnotationAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Annotation'])
    ),
    gdtNoteAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['GDT Note'])
    ),
    flipSurfaceAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Flip Surface'])
    ),
    joinSurfacesAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Join Surfaces'])
    ),
    exportFromEngine: fromPromise(
      async ({
        input,
        signal,
      }: {
        input?:
          | {
              data: ModelingCommandSchema['Export'] | undefined
              kclManager: KclManager
              rustContext: RustContext
              defaultUnit?: ModelingMachineContext['store']['defaultUnit']
              fileName: string
            }
          | undefined
        signal: AbortSignal
      }) => {
        if (!input || !input.data) {
          return new Error(NO_INPUT_PROVIDED_MESSAGE)
        }
        const { data, kclManager, rustContext, defaultUnit, fileName } = input

        if (kclManager.hasErrors() || kclManager.ast.body.length === 0) {
          let errorMessage = 'Unable to Export '
          if (kclManager.hasErrors()) {
            errorMessage += 'due to KCL Errors'
          } else if (kclManager.ast.body.length === 0) {
            errorMessage += 'due to Empty Scene'
          }
          console.error(errorMessage)
          toast.error(errorMessage)
          return new Error(errorMessage)
        }

        if (data.type === 'sldprt') {
          const toastId = toast.loading(EXPORT_TOAST_MESSAGES.START)
          try {
            const source = await gatherKclProjectSource(kclManager)
            signal.throwIfAborted()
            const baseUnit = defaultUnit?.current ?? DEFAULT_DEFAULT_LENGTH_UNIT
            const files = await rustContext.exportSolidWorks(
              { type: 'sldprt', default_length_unit: baseUnit },
              { settings: { modeling: { base_unit: baseUnit } } },
              source
            )
            signal.throwIfAborted()
            await exportSave({
              fileOperations: kclManager.systemDeps.fileOperations,
              files,
              toastId,
              fileName,
            })
          } catch (error) {
            if (signal.aborted) {
              toast.dismiss(toastId)
              return
            }
            console.error(error)
            toast.error(
              error instanceof Error
                ? error.message
                : EXPORT_TOAST_MESSAGES.FAILED,
              { id: toastId }
            )
          }
          return
        }

        const { up, scale, schema, ...formatData } = data
        const format = {
          ...formatData,
        } as Partial<OutputFormat3d>
        const exportScale =
          scale ??
          defaultUnit?.current ??
          // Fall back to app default units if the project setting is absent.
          DEFAULT_DEFAULT_LENGTH_UNIT

        if (format.type === 'gltf' || format.type === 'step') {
          const { camControls } = kclManager.sceneInfra
          format.views = namedViewsForExport({
            namedViewResolution: kclManager.execState.namedViews,
            fallbackDistance: camControls.camera.position.distanceTo(
              camControls.target
            ),
          })
        }

        // Set all the un-configurable defaults here.
        if (format.type === 'gltf') {
          format.presentation = 'pretty'
        }

        if (format.type === 'step') {
          format.schema = schema ?? StepSchema.Ap242
        }

        if (
          format.type === 'obj' ||
          format.type === 'ply' ||
          format.type === 'step' ||
          format.type === 'stl' ||
          format.type === 'rhino'
        ) {
          // Configure output orientation from export options.
          format.coords =
            up === 'y'
              ? {
                  forward: {
                    axis: 'z',
                    direction: 'positive',
                  },
                  up: {
                    axis: 'y',
                    direction: 'positive',
                  },
                }
              : {
                  forward: {
                    axis: 'y',
                    direction: 'negative',
                  },
                  up: {
                    axis: 'z',
                    direction: 'positive',
                  },
                }
        }

        if (
          format.type === 'obj' ||
          format.type === 'stl' ||
          format.type === 'ply' ||
          format.type === 'step' ||
          format.type === 'rhino'
        ) {
          format.units = exportScale
        }

        if (format.type === 'ply' || format.type === 'stl') {
          format.selection = { type: 'default_scene' }
        }

        const toastId = toast.loading(EXPORT_TOAST_MESSAGES.START)
        const files = await rustContext.export(
          format,
          {
            settings: { modeling: { base_unit: defaultUnit?.current ?? 'mm' } },
          },
          toastId
        )

        if (files === undefined) {
          // We already sent the toast message in the export function.
          return
        }

        await exportSave({
          fileOperations: kclManager.systemDeps.fileOperations,
          files,
          toastId,
          fileName,
        })
      }
    ),
    makeFromEngine: fromPromise(
      async ({
        input,
      }: {
        input?:
          | ({
              machineManager: MachineManager
              rustContext: RustContext
              fileName?: string
            } & ModelingCommandSchema['Make'])
          | undefined
      }) => {
        if (input === undefined) {
          return new Error(NO_INPUT_PROVIDED_MESSAGE)
        }

        const name = input.fileName || ''

        // Set the current machine.
        // Due to our use of singeton pattern, we need to do this to reliably
        // update this object across React and non-React boundary.
        // We need to do this eagerly because of the exportToEngine call below.
        if (input.machineManager === null) {
          console.warn(
            "machineManager is null. It shouldn't be at this point. Aborting operation."
          )
          return new Error('Machine manager is not set')
        }

        // Update the rest of the UI that needs to know the current machine
        input.machineManager.currentMachine = input.machine

        const format: OutputFormat3d = {
          type: 'stl',
          coords: {
            forward: {
              axis: 'y',
              direction: 'negative',
            },
            up: {
              axis: 'z',
              direction: 'positive',
            },
          },
          storage: 'binary',
          // Convert all units to mm since that is what the slicer expects.
          units: 'mm',
          selection: { type: 'default_scene' },
        }

        const toastId = toast.loading(MAKE_TOAST_MESSAGES.START)
        const files = await input.rustContext.export(
          format,
          {
            settings: { modeling: { base_unit: 'mm' } },
          },
          toastId
        )

        if (files === undefined) {
          // We already sent the toast message in the export function.
          return
        }

        await exportMake({
          files,
          toastId,
          name,
          machineManager: input.machineManager,
        })
      }
    ),
    boolSubtractAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Boolean Subtract'])
    ),
    boolUnionAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Boolean Union'])
    ),
    boolIntersectAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Boolean Intersect'])
    ),
    boolSplitAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Boolean Split'])
    ),

    patternCircular3dAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Pattern Circular 3D'])
    ),

    patternLinear3dAstMod: fromPromise(
      createModelingCodemodActor(modelingCommandCodemods['Pattern Linear 3D'])
    ),
  },
  // end actors
}).createMachine({
  /** @xstate-layout N4IgpgJg5mDOIC5QFkD2EwBsCWA7KAxAMICGuAxlgNoAMAuoqAA6qzYAu2qujIAHogC0ANmEBmAHQBGAJwBWABwKpSqTQDsUsQBoQAT0QAmdQBYJYmmPVjDh4YsMKZAX2e60GHPgIBlMOwACWCwwck5uWgYkEBY2cJ5ogQRBNRkzOUsFOTFFGhNZQ10DBBkZCXU7Szl5KRMTWxNXd3QsPEI-QIBbVABXYKD2EnYwSN5Yji4E0CSUqSlDCQUTGRpZefV1GWF1IsQxbYkTOS0FDRo5dRpDKTkmkA9W7w6AvyhOsFxAgHkANzAAJ0wJD0sFG0XG8V4Mzmigk8nUFwRMnUwhMG12CGOC0s9mEGlsOXsdweXkIAFUmBAhmAggBrfzkAAWAQwg2wmFB9DGrAm3F4xUEJg0EnEcls8gUhmWhjEJl0SWq+UOJmEsjETnUyjExJapOIH2G-wC5BI73+JAC3CCITCkzBzB5kMSQjmmvMq2MyxyaWECgxpxoIsMNGUpWyKh1njaBAAKqgoFBMDSMAAzEg9TCBJhA3A0n7YNgAI3ZHD09pijsmUJdUoUhxoeJk8wUmnycv0iHkgdDW1lOUqjTc9110dg9PYTKCqEwfwC7FQ0+NjLIMAg5YhVedyXmeOkMmDaSFGyk9gxc2ECzsEqs232cluQ5JbQk2AgSYIAFFPgC6QzGevKz5LdBEMbIJEMJtFBPGUGyOHQOwQVF1EOFFUWRJYbnqSNHigF83zAT9vyNMc-yoKQogdOJN2mIRrjrbIjlKC8oIbHYELkEw6wsIUG2MPExHVbDSTw98Pz4dh-h6DAAKooCaOSPFA02WpTAbCwrHbYoZWscDTlAhFfSWORhCE59X3fHwAHcwDAJgZN5KZ+CEapkNYhj8lA4xCgQ659nrKUbDyPE0RMx8R3wESCIAGVQFN2Hsp15MERRhDhepjjFfcTzY4oVBlCQQ1WFVrCOJYFFMiLzIIgAlMAfmnP4Euopzkk0ZCck0FLhCbG8MTEUo61xGw2oqWoKtwqqCC+FMU2CLMcxGLlwUAxyZlVVzg3EGQbGUaoz34uEMn4pwMm08bIoIAAJVo+CauSWuSlYRRoJssmMOZ5gxUCaEDH7zguLR6kMc7Jp8RksEwO7Vucp7jFgptOLo4Qz1G8o8hVDUtk0EH8Ku6dFooitZOhhAcikCRjMcY5NhWNIZQxQR9jrLQxQghxpVlHH3wAMXZJN4qWyiHOrZJql+85VmRPJbFAr7VjkCmmy2E972ydQuYIohl06FMAShkWREscpLnEFEpE2Ow-R8qUFfkAacXDYGwqjSrcYAQSYJgwBIc0KAJ7liYNvEFesKxNhsFZ7HgrTNi4oUWxMATLCkDXY192AgWGfXgIqBZJWqAo0TqBRo8QfJTEWbbmNA6obFT6rUEGLPBaJ4Wc-mEU3pbYzNhVKQMXqJYKclK4LGRPFyudnCLp8E0k2zpLNFS-JlHNrGArkAexWQ0pzaWBFrBhVOiEwbh-eWwOc5euFkQM5ZTiOTSy8T5Clipo4tBelwp+EyaAHEAAiMYAjc0zrmWAnJCYbnukkMmFMLxZDXrTeopdkj5FSizcU7N9ycx-mZXGAAhBcSYyAvB6IWCSJAwgLwehUZe3VFB1CsPIZGCF9jXxyF6OoGh1RaFTkQ-GpCyS4DtC3aBJNBCmDrFkBQF59yD3yH1Co0j7xwRqL6fhxDva4ACAASSIsEahYiVoGyRHCTQNhgxBU4n1JQyEhRSiBjKMQKc8Gu3fAABSGIaHRRBsD-HIBmH2AQxAAJobA448CqZIJeighmKozCYLZpKDmg5mguwmrjLx7AfEBCingb2RpQnhL2JEymiCaaxPpghZKHckkSilDg1OYkWD-AFlAkxOcbCLGMsobqUtNR9XRorNQ9R9whhKqnZAJB6QlNagJRYVR4S+hRLLHy21yZZHEFqVE7NU4AJCMMa0SZbQRGMZfJKWRJAnilkxMZeQvr2HJtTeoH8NhXCduk6ek0YxgHEoIecggiBuzCectu8kBLkypr6KU6xjhPxKMoOE+wZAtjJpkb+Xzf5ZP+KgToTB2AAtQIISAHA5kiGMNIWo+RVhVCMmeJsqUnBChuAJDGmLhwZIul+Q0AQ-kFk4PgX8E5mSwAaufIWiUWrzCOIsewwYhTGRcTlIQqVsgXDZQnFsJdPmcu+fhCQjJXxgA8QtWABA3ZtOwGmMIAQoDmiYMyMA+LOCQDmaMtV5xuriDZhsbyMczCiH6qs2+1gOVPncWACQsBGSoEsqasgcALVWptYEe1JBHUBBYEwIJww1xgqlUkQew9aUFElObVhxQXGBm6rUG42xTD2HkOdHw44mTEDIJQSGBbmpJBuWUDIRVsilH0v6vYidzFOEsHkFQ6EW1tsZAQA5-MaTBDeAaSBAdwUtUUNtZUqptoai1PE+8Ip+zJMaTKNJerhKtr-AQcgLQ+UQA4CyHo-w2jCqZO6lY5MGxbCPKoncGJNSBn6hoU4J4zjInnfeog3BYCULwAESyHBmS4FNJAAIPwSCYB6BK1uhbEA3GFNw7YxwlA7T6sFEUvpYnKzsA+LFz470iokKxpkujcbTPpNaddnxsMAk4HPd1WQzCOFKJqASMEUQo1RCKOtLYmxeoErBtjHHGRcffDx1dYB+OBFjR+gAXtwQY3aOkXOlSXZCnVrAXFVHkTY+0Lw9NRaiH6lGmM3pYwu9jC6tOawQ0hnRhnsAmc+LhlkArO0EfESLFQ5tpDLG4ZxFxpQEWenat6hBTNtpqaZH5v8AXiBBfNMhv4Vq55RcQzF0T3TzgDVsE4fYNifIXjMCXEuaIbgZCOF5iNuENOFZFcV+DuBENlZ0W7AhPgAgAA1ROcQpnUXZFx4SoKTqlOGdMhRWHVflxkw3OO4zGxNkgyHpuzYAJqLbjvuDZW0UV9W4QVYNWg3NimvQNo7h2NOjdK+dnRK5549pgcRyOhxabVFsLsrYX0ZEUwqKpQGigDs-f++N4LAQkz4HYP+UHJNZA-RQsYYNpxqgXC+lLAqJdciWPWmjv7J2AfIa9v8L2uAX2BKBEaF9NW-buuUs9VEicJZ1o2yeVKlghR4jUDLFEjP-PM8x5NgIoXwtmcwHoAIuHsBQFwKJ0CcJcQ3FKEzFVCAVAHAc6W84fZdXfaG0z98p2scVeE7hrXOucD68WwsDiP01AnmKooBlKI4SWGVg2DQ2wHfhUG7553gWVeA6CBhpgc5UDzdE+HqwL1+oXieciL6-VJDDslE4EuUdFdFeV2d5DsB0+Z4CDdgn8WWwYK66lq5+8vr3zlY4JQbNHFffjz99HdesdgAAI49EizjqAePRPGSDGsKoOQ+xyyRaYFbAVE5ehryNyfqumA+099QNvW5Z2Bi0BpOxCIxRWy0hBOs8i96MdkeGsfTulcu5Zzo-4Z1VAWcR9FPPAdgTdC+bdPtVecoWQFKbaAKGQL6PKcwatCvNQWRIkNxBPP8Cfd8R9DAZ9V9CAd9T9EiEVH9VYAqb1QDDiYDBCJYQMVFFYTiQ9YMVHHA8fJPB9ZcfAGkecacOZaTMoF6A8LEY4HITeRgrQQ4GFNYWRDQdWLgn-WvJMaNfwAIHoDPNdd4T4c1CAM+F8XAeqekDQ9gbQwQcgHAA0QQNgDAOwhdOwvTPQiAsQOZJrQMZYK4BiMUbIM8biSubYROFxdzRwQ-Y7dQuaLQnQlwjdAgQw3MYw0wqNOaSw6w7AWw+wsARwv8Zw-TWAdw8iLdIjBAWwDYOEWRAyGmZEeQAIy4M9OzXrWUDiSeZjCKVQo-KIzQ7QvjVw81AEXFf4CQbMIYFMVAf4Tocw9Imwz4Ow41XIkVfI-o9wy-ReYnMUbKWUbYX0UoEDDid0awY6GuYwNHN2Syc7AzCYsLUzSLPnQYP2AIPAcYhIowvAFIiQGAQldXW4zAQQZ41ADwqoimdVXbIfREL6Y8aQUQVFVRS4KwM4i419H4iLTAarB4ygJ43AF4wYiYkYzOcYyYz4-wQQFEszf47EwEtYlqRwX0cCa4egs3SnHyUOcwDiVZawc4fIREy4wTSrO46LR4gE14pI941AMwr4wQd3bAOeCk8YoEhEcCOoNIIPdk1BOwHIaQZlWoY4F6VmHk19aUqre4mLLEnE-4IY-EsYiYqYyUo03DOUqkizaAowbuOEZsSvWFTaL6WuFCceEKPEX0frb-Xzc43ky7ebM01AEUqNMUiUkkkgQsWAQQPgR0hUsoT-LQCCVYWRPqFxSQR+C4VQPIDQUfLlIbMM19CMubKMggXE4Y0Y9gQk20hMpMlMtM6kpIQfQMegoqGUIfJ-PYOwZCWPXaRGTKA0wICMq7WsxI2Mkw8UqNSUxM5MvQDs500oxwTYOQwfewDYewaQqtFeRYLQOYCCCeXBdo3AtjSsqcmbFvWs+sq0psm04kwlFcwQNcgEoE04aQWUFEZSFUWwPqDKcwTrKUORG4OPcs0MpEwIYHGkYUuc5Ixct8wQBC9cko3tV038+ORjFYSUFxDLAipUlUUUASVENo7zDo2C3khCx8i0vExs5stCjC78zsnCzZM8xQFEJsCoeHOk+oDYGwHLDQM4z2L3BfPHY0f-dgGMlCswt2HwGMKw--QQKS-HDc7Cso7VCmfqT7SUWsDbHEcwDYNEZEfqaUcS7MbXDSmSsAz4Osxihsgk18pSlS0A+vXAdSj4RfTSrCsHHS7c4MKRVQcjOwKnPdceJ5K5VWZQq88fW8rNAEDnLnIJXnQUzEpCt4hc+MwlNnVKmU9KwQE0v2TCqAzcyUKXewPrbbcQPqCtTucpW+CwDiSc5K9nD4NKnndE004Up85i18yUgqrqoqnnEqzKnI9irSwKxwOwGgjie8OqiXRwJqhBFqrktHfJXMTPacXglcAQ4hOZaUZmdhRTUQRwM8NSCmaPPiaWC4LagpXazACQfRDgC1CACAAYH2LMVAcAuZDVDMxOQy2JKwK6zQE84NAPXU6C6eIbbaw66cCQXAG03DYgU+foCg79DizEC6xYdUPEG2cuQ84jWsVfa4dLSObAhK+Gp6wQl63mERGNLNXFFMdkAiZCuM1I-wGYzIuY7IxYpkZYjddQAG6CSHEXG4VZJQM8cUAqG2C8QkTQCMFQ3zBG56iQRmgsZkJgVm9mpyy0waoktIpgKw2YwlAWrGxkYW-Q0WnG7IbpTUVUQeKWzUEmy3K3G+bYZETibYE8bUVWvAt6uS91ZYcmX0M87Y9KOHBCOYCwJLYKWwNQWUSUNHYOggMiGawnB25FeYZhOtPaWO2QaRVUUCc2SFDIKix3XzGMA6z4bASLH2cgTPfa-g5646+QBWNgrMzUW-BEM8ZYZCOwNsSiqde8NHWu-g+uxugJTPV6kROSsbQVfDPlPgAVT9XW2KdmgGzqcoLINzOoc2LQM8SmaQCoEMQGnwgOmmmuuuzgGe5u+cZG1GzAdG1gVdBdHevyQelQf6K3ZA2O0wEODGc4JYXhc2Ceu+hutEpuuerW5mzetm98Tm3K7miw02jIrIhYq2m2iA4QAG2wEOEMDqViWk-aC4RYJYGFCwWRcIwOtjSemAaemB2ep++BnWvW98Aa1y42nmjB82+YhwnB3QjdfB+2jiBYQ8FQEuPbbaZzDrbue+SWF6NHHoTnLPGrNpDTL4XAeSrmiQdywQNRwwuwwYLRhdHR8lWtcCOYIuEMfSRRBCD+coAvQijIASGDehgrYxjRsx9gbR3R7h60okwxnx0xn6gJqxp6YdS4baD5U8diJUeoc2UaUwPLLxw7WqMIei+m1umAdunGtEaoQ4N+GFLYfcBJrScZaQXdVgqUS4YMmCvArJh4xMRGl6288g0IbgL6x9f4XMf4AgdhgIQA7J-AEHLOkWYyJ6fYS9aobVBFdA8oQdc+xQfMssuG3zFpnJ4hAxuCz9a4qAPAB9HAcgWkLEoISgXMHe4nPPX+0u3reHa4cCVSDyaoX9DZ29LZ0IVppMDW9hrDbZ8ZjmnKj4k2s2vmi27BpwkR-QjupQQ4e8H6Ja+oVYIZfqd0jIeER2am6i68grIFtpjWkgT6z9CAc0OKEZn5hCvR1B8wox028lkgOKQQUZ352LTpeSYyFfcDZWTUSDC3CwRLaRjKUZadUKG+5p6l4F4l0loVJlyltlmloJl83hwlSwhVwlJV4FgGjzFxwMujK4WTHyXS8vPi1YV0NHIgA0H8Qlv53JpkA6gpyZrcNEZ5iTewDQdx5QOWVanYhrC4L0WRK1m1o0O19pvZy4z9PpgZoZvAbW40UNqlsZtpr+neewAMVYWUY+62A45Wt+OoF-awENoiAIcNjWzpoVQ545t2T6xN0t7Vol6tg3e23OcCCwIqf82RQcso6PeW5U+8PeY4Et3lct+mzW+NmNLDa10t8N2lsFvhiFrBoRmFuI-QwwDu4KlJMZFBQurSCwZCHuGwatBJCVvF8fGd0d6Vol8dklr6zV+t3lRt5B0F1CuaBlkqilwlK5w0Vl69iZgKkmC4Z56zNzLUDCFA2EbaNzUOGHT5nzPAy921-9iNu9lkL9x9n8Z9giFVli99jVr9qw0Nv9lNgDiq7SwdJSPiNUPISurfOsEI9UCC3yOoNHaw7RIITOEF0UulwAuqB0lGhw0-PHSAyVbS2QeTBBbISPY9WO5FpLK3YMNUNENjkhHRDOakA2pinhqYvjnDP4wTnI4TxkUTwjbSkQcPRiZQHwlyapYoaHeBHcUCeVA8q17gaUoVecAIDDd4L6-T-Ded1CkgRDV3SbAAOUwwgAADVcN8MgT1QbHVlC3to4k2ELgey1BjwsDWCz3q7EP3OhNP0vOfOsN-OcPnLnyWLgv2BQvAcIvfOYu8MOXLMuyyoaCcEVQ0gxN3a7xJAHNbHxBdiVOMnI3X1PKsdADugQDZKDDX2zCTHxvJs-2pucjFvAd2lAORZHArAbqvUILA2BIUDw8NAtgxD5nCH2q1vkMyTPc9BAv5viUrvvKbvMAtcgT5NLghQVhzgbkEUVZJAcyIK7dZRm0Rukqnu+SPdXu7uUGPiFu1L7ToeFSFh+pD0fpZd7xK1iMEQlI89jhZdXp4OaK8Dwf-81driNdbvvc9ddHYfUL4eHLSSKffitd0KfcW2XX5IqYFYLxGNmJ4DagzxFDwIeLSgKnod4rz2Ky4L7KvLIeZSqfdd9d7uo0GevKpTCu55WeleOfNutxtvD3S6fQ2DgLY7O6RQNht5q5upLuyfG8M1m85sVeJA1fgs7D08iUUz3vJBTBHBD6HMa4S9ZFDh9gJ5VhLgshJe8ubyZeIf7eM8vOrtnfXelv4-PeywcbaSB1NhA83l8h3b6mRyWtWiXJipbeHK+VZ959fK8dk-Hu1KZ858-iNKgTT1k4h9ahVRRA5YDgEkc+nBNpTBy+5fT9zRXusA6-VLGfR-z9zM9eueWxsR3ssySyUovoJMQTMJaiI4lgrW+D8m4xFxrVzVjqeL23AMrgq8Ld5hnnq0zY0QKhx6RutYnXD+0Tj+M7ijyPArSoh7ZQvXL++wa-sYDKB39nafqJ-pKzYwv826b-J4rNAzqGBOeLUX-ufwAHbdtgARHbmAJUiP9GmmzRDvvxpBwCP+VAMQMgKLRn8r06Aq-gEXkDmBMu4AvAXv1f7EJ4BJ-EwBQLLhUD-+OPDAdfzggMCY8uAmuCwNgFsDSBcgLgQgFQHUC+BtA2OscHJg4CH+NcfAV80IGsCj+CAqgMIGkGyDeBp0BQblGmZCD7+EAyAVL18wwCD+EgnQeoH0FrMKYkubVDtHqqx0EElRMOkvCgpf4mm0AogQEBIE6CFAjgkuM4NECuDaSqCI+pIyWAqkJMWQK4Fa38TsdnqeTdpsdVRgSZEYUtMhml2FB2ANSftSUOHBSEBJ7WuzStlAEtAfojmujWtr01SF-Nm2O9WQr2BuDZQZQgvNLt1GhKgNIMoEDfOULSHjtqhZbEltgD6BxsmazIcgM0Oa4ulMQGwMoGGjSBLVnEgrLUCL0aT5krgPqEYZUKRoAsvqfiCodx3nILt0GS7fmtCzyKwsICJgeFgrA7aqhmU7yfuGwlOCpRCaSgAiqhDGjP8FhsrF9PKww7zDzhzvfDoy0I4Qj2OO9BombHJylBYIWPUmN7URyo8URymXfkCPOEgiyW4IhYVpxcrBMpi0Iz9sy2-YLCxasqc2PZllyo8e2OQLIOYGzKKREQXWMQbYKRqwBswHAQVDUKtpZpsAXsKEfyItpOEmAooqaimEEC5hIAbqTPi5DSifxlgWwFsBbneYFR9wIAu8FXHUEIcAhWgl6nyJwA5JyCC6EUWKNw6vkzRHAQWtbWlFex-icohURgHzTSCOCkjcQAlgEimBLKGIXpPLVkAJJgwMObkcQN2Ym0v0zIQkukLp5mFwWmDW4Su3uFrsICwhIGIsDNi+iAoMtJxuIGVCopkWKTDzJGKCHRi+GsYgIPGNya2i1WvNZdjkWEYZjTOcWLcPbkODXBVQt+L7gA3s4LJC8YcIiuPD8EEDoBwIvHHxyzR-UBMDrQIfTSyFgRZQh9Hip1wHj6U5C8gFxOuN2iHCBCjIGcSwHAIVt9mQqNmv8EQyzjwCH1L6peOvEnjPgANUuodBxAD93saI15ArGA7qgHAlwU4niNGFHibIN4+cVUPPFCjumnOMCXJUaHWhQCX1J8Rt2-5AdfSUiUMS9F9Dd8nG6kC3qBGBqaAvWho4npOPxHTjQJyEgkWCKpHGgpxIEmkMhKhEkkCOVIqwgsIBQMTBAyEl8RizsBBpw+Rrfuk43yDkx74GpYdLIAPFzgGJsEs8VG085Gp-gSEucXJWGZwj7WsknifbWDjG5doTyGCKgjgjLw1Ih4ZEJl2kkUTGJqk-5pO3BhNDyJWk1ScxOuEpioWaYpYg8NgByBnhBUYhj9DvhSgt4CXe7JlgIn7gzirDYhBkOdbz8UBmwBWK6D3zypNAQY7KOBCuB5BCQWZWGhoJvJRSka4wzRr9VvHwTipsEl8cKGDw8ItoDYd2ssFhCcQmEoY9xrlxDIk8CpHTSCbWImJ0T8RP7AECcxlLnMG8VzRYaUW5ZiS1gymFlMHCDGxITyqIHsdYAAqRTH6VQuVjUIfZN0XJH7TVuhQCQvjdwD8I6JYhcRpTJQBUTvgGIGRR92p+U9aYVO6ldU3YwLGYQmyboviWwbIq4OsHxCm9Bxp6aTGtiYIZs1ptk2YZ+h2mJi0GTY1MS2NXYFEFAurZYFdNFBiw8guZdiJCkoYHs6gFQPiuDKslySFxTrJcYUw2Cvwfo+QbaNJwBmIBFAYEN5DKhhxtUwerDJyaeLGHdTypTEsqX4wqk6SIaXJHhBHAoru17MgaXhLtFUSKoiZnM8CU9IUk1D4xGkmkANMGYZEzmFzWAGNK+n+4-UnkcQj21F5slKYicH2qqHlnHibJYwzaeh1omwNiZTEmGfS1Ykssm6nEvjtxNUkvjKUDgJCPMCVSoJ3mg0VFK2A7Zogcg1syibbIgnKyZJ-iFSbeOGafSdJYoaEjI3vicke2qoBZFTAArpRbGJE-FodktSP0FZgQbmQnLxxJzYJb9TGp-R0lDwsp1MJwCwgRQ+ofxZUeOKHH6gxzrJXM3ZuwyhkBIXJcM9yQjPTEFEZAurfKGH0RAqAw47tXsfYkli1hw4D1dmRXJtlDzjhdklmlvRfY8crhE8wRlPM8lti1AurPIChGlxZSWUnciCJeGMCxwIIaoUHlAMnAo1axVCAiH4BOSBBhRoxa5jjXDj4THAHmPbBFUYLCg0sK0k6cxAOzecs8Nqf+TaCAVWixUM4RiQtHJTmwFgpsUQJsFQjF4akLmduVLBeiFRAy50MgNgE6BDAiuWeEBRcIUpRp6FjC4YJ7zQUd1mCDCbqC4lqD0o5O+4JLGpEj7S4IGXBThUws84sKFoJIyrq+VkXcLAUvCnGvMDAy3x88u6GuJ8OKBtg2SyqAkItRcR0KREXC5havXXpCorazvVRTkUBRW1jqwfZTBKFVIwk0ReNVflos8jk4LFDCuRTUK878pEMlo+9A2KmKOLPeLinGiIF77wlex48G4LnL3TnBScFdFeHdK5RW0fA4qB4FCIXT5KcF0yJkAUjmQrAee+leQEwncYDiXQYi8pulxv5dhzg50PJQUpaBKKja5I4pQUqoRGpQF0giHEIr7grSYSBi2iAcSQiZLOIA-VEB0v6WlLuljfUUbFNQnxZXk4EPigiCPCnBJQ8SI3G2BUCW8zyOS6eJ0pWUYACAajNZQnyOqaLtICmEdAiBtgPwjlXdRTGcvWBLK-wJSv4IUsfR4B5hGAZ8ZourRXSPGjmUUDhIFDvyrpJsaIUcSJ64QrlgK7pV4jH5Jg5+myq-FuXpJ9YjIjCYwPEh0gnLNRSgwCQlXRVgBClCNWAB+Cr6YAooNffynivkhQUuI3QzUK-KVhjptwlKdhJ9z3wO1r657WlYUqi6a9cM7qU6HIRDBvDFVVcBmLfgKiDtocpUDKBcuEiSrull0ZnqiVDq98jgfqThF5FQQgRZC2U6PEHiVhV0x8eqm5QAkmruoCVDQe8MSrfgW5kozzClT8upUSrllGKm5Z4H8C6ZAFSo6Qc2CHo2xGEnqoSgzFMH+qEQ5y86B7Bsqfo-kEkKSGwv0bZrJIGAN2Ihg8DCE6wVQRWuyRKgNKyiNgBWMGFkTJNOER8Lghmq1xZrxIha8robR04SAC1ua4tewFLU40EuFamUFWpB5B8zAWbCOKKFEklyDGElPQOQWsi2QoRq6pgIOuHX6DJAN4I4N7V2SMQUCt81IM52k4sx01S6ldTZCYA9Le1sADdVuvQDHVp1qWaTKHwow9CtItQUARsksSS4dVz4NtcuqFSnw4ozvMDewCfWei4pCoVyDgjQg1LUsKMJFLSnmWK19gUk1tVetA2xQ5KUSiQJBug1zIixKIIVsiw2QgCheUoSooGXPICQJy2GzNUKkAL1QcFzvVjeKmI2aLX4h6MiqpB+igRmRtRPyTkGTjtZh2TG9tSxrqjio71ZIiQJxpwXcbo19EPcofBnQEUY6hiq4KIS3LD0AJxDS9cxpqGxRZomhVhc7zM1zQE0uYFTbBr2A+90onqmhonBzYmCkU2QazgxqqKgRjN0m0zTNGiKWaCN1m-wLZrAD2aOVLUWUIcGpSWIiJQoRxrlAvDKCy6FlIppYEA0RRgNn6cGDgD4DO98t2APgFFrE4-86wZsXijiDGSmA+830v3nqTDipZ-NIGmocVsK0EaOtZWszhVvKDrRuoNWiCHVp8gcQpcdiCvGZRLitbyC+W1+q7KnavcetHYrlmYE0BgNTcnEDIFMstwYi6pFGSwB1BlAza7Fc2+Taq3JFzbltnLHdGUBVBrZZAdCI4miIIUFlkQGqMZAuty1CpY0x8y4ahV+2RaS1z6+JSqEkD1MusAGbMgigxiv5voi1ZWC2BO3tb8Y52lioDuu0tchAYOpUlJmWBLTWCA8KRN2IyAI63h2W3CN9pVl8x-AzvJBvzEx1LDT0PYVNYO00A+gGU9Aj0JhP2BMdxxwkKnbWJp34aKuvSiQPTv8CM6Jpy8V6BlB3G1olgcsJUARO9ppBMgnBBKoLsdY6xBprs7XbrH+BS7tKfkBKbwkVBiwUQBfGWISsHz7gxQIYVFYupM1LhTQButHa+X10AgjdgVHbsVCE3S5NQNMdfvYDPreh0eb0OwMjoCAeJcULqT3qSjkoLbyEnQB0ZvTj0J7hCecXsfMsfjWdr+GocoGDtkDvbalX2nDTUJj14oCU8el9CLp7UKbYAye1PbHur0Z6R1ZeJOP4p7iSga1aoSQKoC6xqALWEEKPcunDXHIfmkwZPocjAAALJ93Ab3RIm7AMJwwNVJTBJkeRzAQS1mKDGuNH0z6J9pyQJqLt7Vhrhgc+o-YvoNjL7O6oRVohbCcCPJhZazJeOjBuBR6M0XsM-H7AcWexCkMWK-VfgwTihUl6oDyKSpZJIolpX3V5AFA-1-7v9lAd3USU-3-6-YgBzlcAfflrMMI5ReHEqFqBSgqkrycVd9kF2UJxsXHZ3hQY07DAMDNJcmJoGDB9gD4NM-ik43gLmAjgxgWROerL3O6aDVBgjYIepD0GuyXdX9FhOlDiBHMA8alGyUy5WBKMUoKPbiibh5reOjcUQ8Dpg3Rai0hC1FC2BqnpcmIA8WkjTnDFKAo50izXeXpGZaHhgyB3Tg4aB1DqQd0aswKXpLLHsTg1wTcQlzDSlCm0e2KPbrNwwaGwWc8Vw9uoc1lFp1q48+iqFgj+iB47mRHIoXX02Hz2gusI1wxP0N6ojYhowGtr+huYb+YaC8FvCWwXg6EVeGUKUCj3WEz4zvJo3Zp0PCFEp9BRED1GuAPInGR0Shl3yxAqkHVXKLXafFzBOGJArR6I+4diOakqqmQTiBJyvQDx0ECmcQCJRqO2Ao9gCYBKAiGDgJZuJ81ClAAgDsADj7AI40UeSBWAFgKwh3VDsJ3sQrg06rULR0R0U6ndAWgIHsZARgI4AAxfIxds+LnHLj1x9o-EruPGwCK+O+5Aikrpl53jjEcnedBaQTFBRzvP5K0guOx6vw9Q8aeJwzIEyo4KIZQHBEWYx4ammG6CHImO1cF0TVqbwARuxMYnuYeJ-ABUsz49l8ZqKDgugkwFsJp0SWAaMVFZRbBzoPGaMK7MYX0h2TeKfE1ya9FvblIY8N4UIqpwhhjYnEUBl2CkySmZk0YAjbKbADynOgip4ZbEZo03ILY9aL1JhCpxt8Y1QFHsa4gSoCI1OQQchJQltDeBXZhYYhD4G9PmgwgNxvyD0fR4Wx82PXCePAkbXKAa44gc6B6Y46N6KEIZzEwRoDPTggz6ZqhFBshPSCMgN1PHaXUHgFiq0uIEU-vgNH2ZkzWiUhGowmB+m5uUabM5gGESTAbj7rZJtpA1WiB7wSiBLnnN+lOA869ZwRDoibOZngTLFds52YX2FnYjKgfGkcDqli9fUSiX8soHhLHhNjbUrlCmdITgEAQhiTE-6eIT6JDQZ5m43UhZGsQ3hpULILYmFkXUoIFaffBOc9Mnmrxk+5k7OdfLtmrzp5n5jcdAFSgr0m0ZTBwT6iMpFpLiIYfuAPjnRskuSM4dzmCShJnewnHxOhfSpiAIANxxmBQxtNfwCdfR+ztIxFCKg2YnxlC94gBC+JUh6VEJAAimM4XGLeFnnARaIsdRoStyJ4xRYZlk1NttF1E1wVQuMW8kBSTC2xddkcX+mCNH2DxaXN6GhAfF0i3cmh1BiN87bB-CidOX0WckUlpS0UjYsEaFLuAUyypbcO6HytEiDS91FiaCWETHkFxvpeqDiWEqqi6xcKOwWzhugoa1sxIG+w+X5FNY-yzSECtgAEAYpE0PEEiDCE90FguOutrI0MwOCJTI6E2k1EHLAlVi8K35fFQBBorUx0K5YuCXN4irOCkqy0FisLl4roiOgO6j6GQKlgicXo8ZBuADxmCK2WpbsX5aLKZFFVwUc3jCWjXqrfwZ3uVaCWjXQla9cJXYqwXip6r9URq2cmas41BFcBZLDqR4PPmakmVrbQ2BysbA8rw12a9YvGsRKRUU4djQRpmsFWQlWea60tb-B3W-gq11AOtY54kaJ0QAkXDYCEqP6nGvVzrmNqPRI67ghneANEAGyxHBAv6fi85fIsIoRAK+BGMHgpwdRHdVUeY7+VyB2q5qFaVVSHo1SAw0s9TA8-qnUJGoMAEW2G-ZZFhvKRe6BY8J-AtwygfhkO05fdoowaxo0saeNGaliPBjp0mMveMHA2wUNrDvOw8KqAXUaZlzTCTuJHTDGeWMrLiPepqJRANZhoERTTPhGXNVUcx8WjIKYE+hycO4h9PpD9H3CEUDbAWcwjET6IbpjbFcFsGbdLKW3co1u64EbP0pqwvjnRSIqkTGkOzLIjkFbTSUyBpRAoiCDq1+uIwsj3QNgFfr5tGMTiCsSeaNE4RNDeUUahKQsDkSZaR3lzKI6QFIqzYfGBVhBsoARUKj7q6YbpqwSTxl4vdeqQpSklabc3LZrOVcNQEdEhITom0YOxzD91IP3SCsSVRHp3ayrd21LcR2VMOWpQqBTVSdsorLjQJdYwDIRFu9H2nsy9qyUZHuyviJyVBaUvCDbHNWNixIS4h6MA+1WnIn3F7cas9Jjxti1ghLpMdYzE2L2oQVGYPGXvRQBKn3KtVgc2ElroxkKtIwvE4OH1hK7ZqbeU6e0uuxxsrZewWdgKfbLxqBaCOxNEFTgRZ4OSM5wCoC1naojVOcY1YJKVXnvjEe7sgCPHLbtz5iGqCye+QyQY0K4Ru6temqLdsYS01x0tHtrQwKgdXBt0jIpo9R2rjtg6ot-iVSiBjK0f64NVKE7Xe1HRQwmdlB4dj4e7MUakxXDKLY7w5inktjS4BvZlR1g5q3tTCHssVtq06aw8g+Yg3ZoKP5qtjZUigk6yy1WRpOJLdKDWZp0F6y5zHmBVkStVfIIVK6t0hgi7ZGMIVHR0aIKyMMDQ0DHXFFIEcVEI+JDUci9ssQ6itk-SL7heEgZT176LDdafPQ4Ci2gbyzZzrYEVVg1FBWt7tg4A0iwHynTDSp5k+qeGPGFmAUWzgj-LBo0IAGHtuXQwT3hUUDGmXMWxG5pPmGfTuBq484ZgA6n81Q+jweYOnAYhTB5wYwI+0HCRuPjb6uYz-A6MwnH3VlNvF4NByidYkqw3GobCNq0cY7YhLEeSxeEkW-0CC2i1G2ak7MTHEIh-Ed1DYPnSs5s1BMQkyV+mAIOp0KEVhMdDtJ4FsA1S30P9mwQmt2u85Q7yToXtQvXHgDqeyER4hIbtiqWHs-i7c6ELQGdccdStSOEbE4WWxQ4KO0gfd8DJlNWBojKb5gORHuTJjRyRukLl6ne0JG0TsOCj4hzwZWBbkU68OBolQwPZVV77yDlJ4diQ5ht8X-Dxe16ChTbsIIu7XvWScxZtXkmXqEdsh2ZcEvRrMbBF4va6P9bF+0mGVDtoaCuRekPgw+Iy+gFJsxXo3Ua82zqcBGxe06B-v4TN5uhsJ2wQioPARDWudXtr8dqy+1dsvmXdTq4FdKqK5BBuHrwp37x9AP5giSbjN+yxBEOzKWGs5NuyyzdL9In2qQhmiM6takHEaTZSPvanuHZ2OpCWgxs8XtW56IgRtOzbG02dhzgNODUOqBcRV4-XBWMbB52evedIu2GWLgO6Zv68aZEeBEH8NjhEUQKENSITCGPbgvaKY3MnpN2ALqyZuPd4UD9BaJ1ALZicFAvJgsAXguSQMHuMPyxwvctcd71yNLg4hMJDw+0ZXfjPVA5l4SZ7tu7yQh6I9-3r9o8KJsfgge6gKMVGTGpoZf39gP71XH++1w68APKH77qiDjeTO2uW23crKC3IavSJh9uD2TwQ+Ef2exHh994VREkKGUE6FYP1DEyvHXjeH1PPH0d6MP67pZKoI-Baf7sK4Ak9eGiGUBCeG8TeRPmJ53e7ZFqL8PvNuTI8iErcNvIB4x4r6N9q+uORkGx+lykfioFZowJjML1vITYi1JTzohn7j8hnSHlc2XSalBQ1g6-HJ73VkSpLGMk9-wQu8CHBDGbvWkmEBXE9d8ceScXvVmXdKDd5Y+lXKZq4kDoWjh7nzd-JC9DtR0es6B-gC6rRsxjYCUpg2FUsnxzCXIbp1w4hD5pZdNljnbWJp-FehFqB4VFNV6hejXqokwvoKLcfg1MPtufBkkohmWMpj2S8aoD14Zp2Tp2Cwup6qDkKdPP4AU2xCvmhy2NfBDEObxIAlc0Tq3S3p1zR+Nim4Nk0nRZoXjRhgGH3+PVjs-3C+fPX7GkcwCl2pgHsTwJ6XSB3j0V6kmwFYt-tGglETWrRzojd1F627ZjS8byL71+OVeo9wwTByQvO61fPfeR1Y4UXWJe+5eaSFTMx1BkVDqhrAqRgskox+7vIQwlkyuc9S+fbRAPJcAKcZFeRbn67aulJHsuTo0-d5isrqQnIfElTPgHL55NBAtZ1rKmZcAoCLzODZd8yPP2OXvP5+EvDEPTWCTK93UyNPIhmnbfcn61SJ7tOpXFgfa1f0TefVc3Zod62lEjHJ5vhR1re5bctNQauoyaj3KAbzlMgZZJ-R9N+2-FffPoN0VyUnJzhfp3rW8Qo7bzAVIMOtWN2PGR9gYSaPzL2b-98W-95swrDGrJkl2+nX3Q+BGtk8tIgLcfcO7OtprjSYiZuPqH1uEHR-p-aMz6mVjMMXeoksvvZRJ9mDuhlOpgfuxQLOQkKOkXPEeEljZs8yCql7pHfPxPvBANK-vXz9KrOBEayB-ZQB5tHn6jekXjfkBV7-Wg4Ilt5Fbe2dtICQKOO4vYz7PHE3zsQbkEeZLLZmd+z-lfo1l6cCyzfXIg05lIssluEsNF47FgY12kE78OpR6Xm9IZIVCboFHE9RkREQI1hUAdLcIULZt4AU2p99-Z2TjlpwenxXw0Qe+X3wioIMXPJ22EXF6QdwQAIels-VPztdyCPv1UkFHCGm5ZgofYQPggxbqAY44mNK3x5+dDL3LkyAweQD9xhBf36lQ2DlzMB1ION0E0PldiEMplmXrDc1VXAeRJkNpUEWt9HZDmRz88fBUAbVTKC2XcZhKAVQpxUoJjlcFrAF-DkCqJauUJda5ZSXV9TvWVFFBTyJp1DwEICeCHp3MFSDTsrZFANp9U3OyVHlyAe31thmpNzTwdc5X+ns9z6KRGyB0vH3wMYVA8gK8DZhQ+SQZIfaO3UDNSKRnAx3mbxX9E9wJQC75HEFWi-l0MVBT-kEbEIKDRYUXOF-Re9eOg1E7EfYRcgsjR60qsvOVhViNRAN41DAdiCOm-s6YEph6x7MASHvt8rJoJesFrMHz-BYjbcl7hMeX0B2h0EDEGwl6SD0F4E46P5RFQAVOlRaAJgppV-QusBNQgMBQZxhfhPVSileghrWw2d1+1DAARsQiWjVUgw+C2RLxUZbIAjo8HCUC+McjDdWuD5qQbn3VBtG6RQIO4eV3fcyNWaSj1INa4Kql7dfqzmBCKFDSZQUWahQAk9-c4J+MlNP4GuCkXV+XpdpGYhUHNQbLUyS18QSDwYR3guwzC15oRNGuCV8IBh70NAbKG-tUlH5x+4lUSihUMpNNrTVwboL4KRNQOONxlAqYbTy2wAYPBxB4FbUIzm0IQ5CB-UtgfMW7ZBTFLTcVWZS2DeV+5dkLy18YBGyuRkbMi3hN5gvpBFA+TDmzdZvfSnTsMJdbB0XtBQSdwSwGgXAQPcfIB9yKdsPXZHzxGjbWAN1rgvyHIxPsMTWWMrdWwAVVOhYwCRYTQ74w5DK9OPUBQE9KkMYM-aFnzeExQIXj3RLKAkEtgURLtzGM7DMfSORggQBWahkg7HUk5y0XIWm99gowDeFnBatVapkWeAy-1fYSgAxD9A3bF7Acg+mR0ojYfOH3oQoSukd1yDdOC44MQ4kyMNGZNIBS45DSJFh9pGHfDFC1QljRcNrgtQHdBGUP2n9IYdQfC1ID0OiGjxSQ53VyMkgm7RmAhKG+EUBG1OoGHQY-bcnSguSTy0MtZwmoRmMFwqUPWhTVREFAga1ZqXAhtkQqH-4RXFEI5C-jcE0BNNQsCE0sXLeYIGhsg3yFLJlENEz4AcTNoEHCCoXd3RhrgD6FlAhkValbBT2ZCLo9cIKU3wAMQzZFO4lAZkNUAqcWoFMoYQR-mSwzg89iPN1OYM3zMEIy0MOCaZegmVRtoDbEJoXGFSAZINRNmXdMGzKcwXpmItQOx16gBTEKhaGGEBgs2EJHDj81zVeHZ1cIiQHoisSa8z-MoAKkK4gsbexkscNsLULfgSI+IQjojLNC2YseqUJGAi3-AS1RsQMNeANDy0PGRgiJLBi36ZpLXMFktrI7UK0tnjYoGsBfyYuigjTAFyO8sRrXy2WsaraK3mNUUNGHvhLEKqjmAGYJ6DDAcgn9TOUF1MK2XdXrIUUij0QxeyIl9WHczG1OuGtURtmCCUEC9B6VnVcBXAIAA */
  id: 'Modeling',

  context: ({ input }) => ({
    ...createModelingMachineInternalContext(),
    ...input,
    store: {
      ...input.store,
    },
  }),

  states: {
    idle: {
      on: {
        'Edit sketch solve': {
          target: 'animating to existing sketch solve',
          actions: [
            ({ context }) => {
              context.kclManager.sceneInfra.animate()
            },
          ],
        },
        'Enter sketch': [
          {
            target: 'animating to existing sketch solve',
            actions: [
              ({ context }) => {
                context.kclManager.sceneInfra.animate()
              },
            ],
            guard: 'Selection is sketchBlock',
          },
          {
            target: 'Sketch no face',
            actions: [
              ({ context }) => {
                context.kclManager.sceneInfra.animate()
              },
            ],
          },
        ],

        // Modeling codemods

        'Named View': {
          target: 'Applying named view',
        },

        Extrude: {
          target: 'Applying extrude',
        },

        Sweep: {
          target: 'Applying sweep',
        },

        Loft: {
          target: 'Applying loft',
        },

        Revolve: {
          target: 'Applying revolve',
        },

        'Offset plane': {
          target: 'Applying offset plane',
        },

        Helix: {
          target: 'Applying helix',
        },

        'Helical Gear': {
          target: 'Applying helical gear',
        },

        'Herringbone Gear': {
          target: 'Applying herringbone gear',
        },

        'Spur Gear': {
          target: 'Applying spur gear',
        },

        'Ring Gear': {
          target: 'Applying ring gear',
        },

        Shell: {
          target: 'Applying shell',
        },

        Hole: {
          target: 'Applying hole',
        },

        'Delete Face': {
          target: 'Applying delete face',
        },

        Fillet: {
          target: 'Applying fillet',
        },

        Chamfer: {
          target: 'Applying chamfer',
        },

        Blend: {
          target: 'Applying blend',
        },

        Appearance: {
          target: 'Applying appearance',
        },

        Translate: {
          target: 'Applying translate',
        },

        Rotate: {
          target: 'Applying rotate',
        },

        Scale: {
          target: 'Applying scale',
        },

        'Mirror 3D': {
          target: 'Applying Mirror 3D',
        },

        Clone: {
          target: 'Applying clone',
        },

        Hide: {
          target: 'Applying hide',
        },

        Delete: {
          target: 'Applying delete',
        },

        'GDT Flatness': {
          target: 'Applying GDT Flatness',
        },

        'GDT Straightness': {
          target: 'Applying GDT Straightness',
        },

        'GDT Circularity': {
          target: 'Applying GDT Circularity',
        },

        'GDT Cylindricity': {
          target: 'Applying GDT Cylindricity',
        },

        'GDT Datum': {
          target: 'Applying GDT Datum',
        },

        'GDT Position': {
          target: 'Applying GDT Position',
        },

        'GDT Profile': {
          target: 'Applying GDT Profile',
        },

        'GDT Distance': {
          target: 'Applying GDT Distance',
        },

        'GDT Perpendicularity': {
          target: 'Applying GDT Perpendicularity',
        },

        'GDT Angularity': {
          target: 'Applying GDT Angularity',
        },

        'GDT Concentricity': {
          target: 'Applying GDT Concentricity',
        },

        'GDT Symmetry': {
          target: 'Applying GDT Symmetry',
        },

        'GDT Runout': {
          target: 'Applying GDT Runout',
        },

        'GDT Parallelism': {
          target: 'Applying GDT Parallelism',
        },

        'GDT Annotation': {
          target: 'Applying GDT Annotation',
        },

        'GDT Note': {
          target: 'Applying GDT Note',
        },

        'Boolean Subtract': {
          target: 'Boolean subtracting',
        },

        'Boolean Union': {
          target: 'Boolean uniting',
        },

        'Boolean Intersect': {
          target: 'Boolean intersecting',
        },

        'Boolean Split': {
          target: 'Boolean splitting',
        },

        'Pattern Circular 3D': {
          target: 'Pattern Circular 3D',
        },

        'Pattern Linear 3D': {
          target: 'Pattern Linear 3D',
        },

        'Flip Surface': {
          target: 'Applying Flip Surface',
        },

        'Join Surfaces': {
          target: 'Applying Join',
        },

        // Modeling actions

        Export: {
          target: 'Exporting',
          guard: 'Has exportable geometry',
        },

        Make: {
          target: 'Making',
          guard: 'Has exportable geometry',
        },

        'Delete selection': {
          target: 'Applying Delete selection',
          guard: 'has valid selection for deletion',
          reenter: true,
        },

        'Prompt-to-edit': 'Applying Prompt-to-edit',
      },

      entry: [
        'restore modeling camera controls',
        'reset client scene mouse handlers',
        'set modeling idle double-click callback',
      ],

      states: {
        hidePlanes: {
          on: {
            'Artifact graph emptied': {
              target: 'showPlanes',
            },
          },

          entry: 'hide default planes',
        },

        showPlanes: {
          on: {
            'Artifact graph populated': 'hidePlanes',
          },

          entry: ['show default planes'],
          description: `We want to disable selections and hover highlights here, because users can't do anything with that information until they actually add something to the scene. The planes are just for orientation here.`,
          exit: 'set selection filter to defaults',
        },
      },

      initial: 'hidePlanes',
    },

    'Sketch no face': {
      entry: [
        'show planes sketch no face',
        'set selection filter to faces only',
      ],

      exit: ['hide default planes', 'set selection filter to defaults'],
      on: {
        Cancel: [
          {
            guard: 'Artifact graph is empty',
            target: '#Modeling.idle.showPlanes',
            actions: ['reset sketch metadata', 'stop scene infra'],
          },
          {
            target: '#Modeling.idle.hidePlanes',
            actions: ['reset sketch metadata', 'stop scene infra'],
          },
        ],

        'Select sketch solve plane': 'animating to sketch solve mode',
      },
    },

    sketchSolveMode: {
      id: 'sketchSolveMode',
      entry: [
        'clientToEngine cam sync direction',
        'disable rotate for sketch solve mode',
      ],
      initial: 'active',
      states: {
        active: {
          on: {
            Cancel: {
              actions: ['forward escape to sketch solve if active'],
              // Forward escape to sketch solve machine for hierarchical handling:
              // - If tool equipped in ShowDraftLine: delete draft, return to ready
              // - If tool equipped in ready: unequip tool
              // - If no tool equipped (move and select): exit sketch mode
            },
            'Exit sketch': {
              actions: ['forward exit to sketch solve if active'],
              // Exit sketch immediately, bypassing tool unequip logic
            },
            'equip tool': {
              actions: ['forward event to sketch solve if active'],
            },
            'pick hovered tool': {
              actions: ['forward event to sketch solve if active'],
            },
            'unequip tool': {
              actions: ['forward event to sketch solve if active'],
            },
            Dimension: {
              actions: ['forward event to sketch solve if active'],
            },
            construction: {
              actions: ['forward event to sketch solve if active'],
            },
            'toggle non-visual constraints': {
              actions: ['forward event to sketch solve if active'],
            },
            'delete selected': {
              actions: ['forward event to sketch solve if active'],
            },
            'sketch source changed': {
              actions: ['forward event to sketch solve if active'],
            },
            'update sketch outcome': {
              actions: ['forward event to sketch solve if active'],
            },
          },
          invoke: {
            id: 'sketchSolveMachine',
            src: 'sketchSolveMachine',
            input: ({ context }) => ({
              initialSketchSolvePlane: context.sketchSolveInit,
              sketchId: context.sketchSolveId || 0,
              initialSceneGraphDelta: context.initialSceneGraphDelta,
              kclManager: context.kclManager,
            }),
            onDone: {
              target: '#sketchSolveMode.exiting',
            },
            onError: {
              target: '#sketchSolveMode.exiting',
            },
          },
        },
        exiting: {
          invoke: {
            id: 'sketchExit',
            src: 'sketchExit',
            input: ({ context }) => ({ context }),
            onDone: {
              target: '#Modeling.idle',
              actions: ['reset sketch metadata'],
            },
            onError: {
              target: '#Modeling.idle',
              actions: ['toastError', 'reset sketch metadata'],
            },
          },
        },
      },
      description: `Actor defined in separate file`,
    },

    'Applying named view': {
      invoke: {
        src: 'namedViewAstMod',
        id: 'namedViewAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Named View') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying extrude': {
      invoke: {
        src: 'extrudeAstMod',
        id: 'extrudeAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Extrude') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying sweep': {
      invoke: {
        src: 'sweepAstMod',
        id: 'sweepAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Sweep') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying loft': {
      invoke: {
        src: 'loftAstMod',
        id: 'loftAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Loft') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying revolve': {
      invoke: {
        src: 'revolveAstMod',
        id: 'revolveAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Revolve') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying offset plane': {
      invoke: {
        src: 'offsetPlaneAstMod',
        id: 'offsetPlaneAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Offset plane') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying helix': {
      invoke: {
        src: 'helixAstMod',
        id: 'helixAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Helix') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying helical gear': {
      invoke: {
        src: 'helicalGearAstMod',
        id: 'helicalGearAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Helical Gear') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying herringbone gear': {
      invoke: {
        src: 'herringboneGearAstMod',
        id: 'herringboneGearAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Herringbone Gear') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying spur gear': {
      invoke: {
        src: 'spurGearAstMod',
        id: 'spurGearAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Spur Gear') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying ring gear': {
      invoke: {
        src: 'ringGearAstMod',
        id: 'ringGearAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Ring Gear') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying shell': {
      invoke: {
        src: 'shellAstMod',
        id: 'shellAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Shell') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying delete face': {
      invoke: {
        src: 'deleteFaceAstMod',
        id: 'deleteFaceAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Delete Face') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying hole': {
      invoke: {
        src: 'holeAstMod',
        id: 'holeAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Hole') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying fillet': {
      invoke: {
        src: 'filletAstMod',
        id: 'filletAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Fillet') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying chamfer': {
      invoke: {
        src: 'chamferAstMod',
        id: 'chamferAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Chamfer') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying blend': {
      invoke: {
        src: 'blendAstMod',
        id: 'blendAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Blend') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying Prompt-to-edit': {
      invoke: {
        src: 'submit-prompt-edit',
        id: 'submit-prompt-edit',

        input: ({ event }) => {
          if (event.type !== 'Prompt-to-edit' || !event.data) {
            return {
              prompt: '',
              selection: {
                graphSelections: [],
                otherSelections: [],
              },
            }
          }
          return event.data
        },

        onDone: 'idle',
        onError: 'idle',
      },
    },

    'Applying Delete selection': {
      invoke: {
        src: 'deleteSelectionAstMod',
        id: 'deleteSelectionAstMod',

        input: ({ context }) => {
          return {
            selectionRanges: context.selectionRanges,
            systemDeps: {
              kclManager: context.kclManager,
              rustContext: context.rustContext,
            },
          }
        },

        onDone: 'idle',
        onError: {
          target: 'idle',
          reenter: true,
          actions: ({ event }) => {
            if ('error' in event && err(event.error)) {
              toast.error(event.error.message)
            }
          },
        },
      },
    },

    'Applying appearance': {
      invoke: {
        src: 'appearanceAstMod',
        id: 'appearanceAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Appearance') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying translate': {
      invoke: {
        src: 'translateAstMod',
        id: 'translateAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Translate') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying rotate': {
      invoke: {
        src: 'rotateAstMod',
        id: 'rotateAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Rotate') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying scale': {
      invoke: {
        src: 'scaleAstMod',
        id: 'scaleAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Scale') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying Mirror 3D': {
      invoke: {
        src: 'mirror3DAstMod',
        id: 'mirror3DAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Mirror 3D') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying clone': {
      invoke: {
        src: 'cloneAstMod',
        id: 'cloneAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Clone') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying hide': {
      invoke: {
        src: 'hideAstMod',
        id: 'hideAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Hide') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying delete': {
      invoke: {
        src: 'deleteAstMod',
        id: 'deleteAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Delete') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Flatness': {
      invoke: {
        src: 'gdtFlatnessAstMod',
        id: 'gdtFlatnessAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Flatness') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Straightness': {
      invoke: {
        src: 'gdtStraightnessAstMod',
        id: 'gdtStraightnessAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Straightness') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Circularity': {
      invoke: {
        src: 'gdtCircularityAstMod',
        id: 'gdtCircularityAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Circularity') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Cylindricity': {
      invoke: {
        src: 'gdtCylindricityAstMod',
        id: 'gdtCylindricityAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Cylindricity') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Datum': {
      invoke: {
        src: 'gdtDatumAstMod',
        id: 'gdtDatumAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Datum') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Profile': {
      invoke: {
        src: 'gdtProfileAstMod',
        id: 'gdtProfileAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Profile') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Position': {
      invoke: {
        src: 'gdtPositionAstMod',
        id: 'gdtPositionAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Position') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Distance': {
      invoke: {
        src: 'gdtDistanceAstMod',
        id: 'gdtDistanceAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Distance') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Perpendicularity': {
      invoke: {
        src: 'gdtPerpendicularityAstMod',
        id: 'gdtPerpendicularityAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Perpendicularity') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Angularity': {
      invoke: {
        src: 'gdtAngularityAstMod',
        id: 'gdtAngularityAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Angularity') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Concentricity': {
      invoke: {
        src: 'gdtConcentricityAstMod',
        id: 'gdtConcentricityAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Concentricity') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Symmetry': {
      invoke: {
        src: 'gdtSymmetryAstMod',
        id: 'gdtSymmetryAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Symmetry') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Runout': {
      invoke: {
        src: 'gdtRunoutAstMod',
        id: 'gdtRunoutAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Runout') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Parallelism': {
      invoke: {
        src: 'gdtParallelismAstMod',
        id: 'gdtParallelismAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Parallelism') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Annotation': {
      invoke: {
        src: 'gdtAnnotationAstMod',
        id: 'gdtAnnotationAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Annotation') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying GDT Note': {
      invoke: {
        src: 'gdtNoteAstMod',
        id: 'gdtNoteAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'GDT Note') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying Flip Surface': {
      invoke: {
        src: 'flipSurfaceAstMod',
        id: 'flipSurfaceAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Flip Surface') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Applying Join': {
      invoke: {
        src: 'joinSurfacesAstMod',
        id: 'joinSurfacesAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Join Surfaces') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: ['idle'],
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    Exporting: {
      invoke: {
        src: 'exportFromEngine',
        id: 'exportFromEngine',
        input: ({ event, context }) => {
          if (event.type !== 'Export') return undefined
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
              fileName =
                webSafePathSplit(projectRelativePath).at(-2) || currentFileName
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
        },
        onDone: ['idle'],
        onError: ['idle'],
      },
    },

    Making: {
      invoke: {
        src: 'makeFromEngine',
        id: 'makeFromEngine',
        input: ({ event, context }) => {
          if (event.type !== 'Make' || !context.machineManager) return undefined
          return {
            machineManager: context.machineManager,
            rustContext: context.rustContext,
            ...event.data,
          }
        },
        onDone: ['idle'],
        onError: ['idle'],
      },
    },

    'Boolean subtracting': {
      invoke: {
        src: 'boolSubtractAstMod',
        id: 'boolSubtractAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Boolean Subtract') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: 'idle',
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Boolean uniting': {
      invoke: {
        src: 'boolUnionAstMod',
        id: 'boolUnionAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Boolean Union') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: 'idle',
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Boolean intersecting': {
      invoke: {
        src: 'boolIntersectAstMod',
        id: 'boolIntersectAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Boolean Intersect') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: 'idle',
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Boolean splitting': {
      invoke: {
        src: 'boolSplitAstMod',
        id: 'boolSplitAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Boolean Split') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
            wasmInstance: context.wasmInstance,
          }
        },
        onDone: 'idle',
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Pattern Circular 3D': {
      invoke: {
        src: 'patternCircular3dAstMod',
        id: 'patternCircular3dAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Pattern Circular 3D') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: 'idle',
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'Pattern Linear 3D': {
      invoke: {
        src: 'patternLinear3dAstMod',
        id: 'patternLinear3dAstMod',
        input: ({ event, context }) => {
          if (event.type !== 'Pattern Linear 3D') return undefined
          return {
            data: event.data,
            kclManager: context.kclManager,
            rustContext: context.rustContext,
          }
        },
        onDone: 'idle',
        onError: {
          target: 'idle',
          actions: 'toastError',
        },
      },
    },

    'animating to sketch solve mode': {
      invoke: {
        src: 'animate-to-sketch-solve',
        onDone: {
          target: 'sketchSolveMode',
          actions: assign(({ event }) => {
            // TODO remove any
            const output = (event as any).output
            return {
              // Pipe the plane/face data from the actor into context
              sketchSolveInit: output?.plane ?? null,
              sketchSolveId: output?.sketchSolveId ?? undefined,
              initialSceneGraphDelta:
                output?.initialSceneGraphDelta ?? dummyInitSketchGraphDelta,
            }
          }),
        },
        onError: {
          target: 'Sketch no face',
          actions: 'toastError',
        },
        input: ({ event, context }) => {
          if (event.type !== 'Select sketch solve plane') return undefined
          const graphFaceSelection =
            context.selectionRanges.graphSelections.find(
              (candidate) =>
                candidate.engineEntityId === event.data ||
                (candidate.entityRef?.type === 'face' &&
                  candidate.entityRef.face_id === event.data)
            )
          const graphFaceTopology = graphFaceSelection
            ? getEngineTopologyFallbackNormalized(graphFaceSelection)
            : null
          let primitiveFaceReference: EnginePrimitiveSelection | undefined
          if (
            graphFaceSelection?.entityRef?.type === 'face' &&
            graphFaceTopology
          ) {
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
            primitiveFaceReference =
              context.selectionRanges.otherSelections.find(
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
        },
      },
    },

    'animating to existing sketch solve': {
      invoke: {
        src: 'animate-to-existing-sketch-solve',
        input: ({ event, context }) => {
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
        },
        onDone: {
          target: 'sketchSolveMode',
          actions: assign(({ event }) => {
            // TODO remove any
            const output = (event as any).output
            return {
              // Pipe the plane/face data from the actor into context
              sketchSolveInit: output?.plane ?? null,
              sketchSolveId: output?.sketchSolveId || 0,
              initialSceneGraphDelta: output?.initialSceneGraphDelta,
            }
          }),
        },
        onError: 'idle',
      },
    },
  },

  initial: 'idle',

  on: {
    Cancel: {
      target: '.idle',
      // TODO what if we're existing extrude equipped, should these actions still be fired?
      // maybe cancel needs to have a guard for if else logic?
      actions: [
        'reset sketch metadata',
        ({ context }) => {
          context.kclManager.sceneInfra.stop()
        },
      ],
    },

    'Set selection': {
      reenter: false,
      actions: 'Set selection',
    },

    'Set mouse state': {
      reenter: false,
      actions: 'Set mouse state',
    },

    'Set Segment Overlays': {
      reenter: false,
      actions: 'Set Segment Overlays',
    },

    'Update sketch details': {
      reenter: false,
      actions: 'Set sketchDetails',
    },
    'Center camera on selection': {
      reenter: false,
      actions: 'Center camera on selection',
    },

    'Toggle default plane visibility': {
      reenter: false,
      actions: 'Toggle default plane visibility',
    },

    'sketch solve tool changed': {
      reenter: false,
      actions: assign(({ event }) => {
        if (event.type !== 'sketch solve tool changed') return {}
        return {
          sketchSolveToolName: event.data.tool,
        }
      }),
    },
    'show non-visual constraints changed': {
      reenter: false,
      actions: assign(({ event }) => {
        if (event.type !== 'show non-visual constraints changed') return {}
        return {
          showNonVisualConstraints: event.data.value,
        }
      }),
    },
  },
})
