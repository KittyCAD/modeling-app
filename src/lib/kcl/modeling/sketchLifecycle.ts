import type { KclManager } from '@src/lang/KclManager'
import type {
  ApiObject,
  SceneGraphDelta,
  SketchCtor,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import { enterSketchModeAndSyncCamera } from '@src/clientSideScene/CameraControls'
import { updateModelingState } from '@src/lang/modelingWorkflows'
import { sketchBlockOnExtrudedFace } from '@src/lang/modifyAst/legacySketchFace'
import { getNodeFromPath } from '@src/lang/queryAst'
import {
  getFaceCodeRef,
  getSketchBlockArtifactForPathToNode,
  isFaceFromLegacySketch,
} from '@src/lang/std/artifactGraph'
import type { Artifact, ArtifactId, PathToNode, Program } from '@src/lang/wasm'
import { errFromErrWithOutputs, recast } from '@src/lang/wasm'
import { EXECUTION_TYPE_REAL } from '@src/lib/constants'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { artifactKey } from '@src/lib/kcl/machine/retainedSelection'
import { toPlaneName } from '@src/lib/planes'
import type { LegacyProjectMetadata } from '@src/lib/project'
import type RustContext from '@src/lib/rustContext'
import {
  getDefaultSketchPlaneData,
  getOffsetSketchPlaneData,
  getPlaneDataFromSketchBlock,
  selectionBodyFace,
} from '@src/lib/selections'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import { err, isErr, reject, reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type {
  DefaultPlane,
  EnginePrimitiveSelection,
  ExtrudeFacePlane,
  ModelingMachineContext,
  OffsetPlane,
} from '@src/machines/modelingSharedTypes'
import toast from 'react-hot-toast'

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
    await rustContext.forkForSketch?.()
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

export const exitSketch = async (args: {
  input: {
    context: Pick<
      ModelingMachineContext,
      'store' | 'isSceneCurrent' | 'newSketchSource'
    > & {
      engineCommandManager: Pick<ConnectionManager, 'started' | 'connection'>
      kclManager: Pick<
        KclManager,
        | 'sceneInfra'
        | 'sceneEntitiesManager'
        | 'path'
        | 'code'
        | 'updateCodeEditor'
        | 'executeCode'
      >
    }
  }
}) => {
  const context = args.input.context
  const { store, engineCommandManager, kclManager, newSketchSource } = context
  kclManager.sceneInfra.camControls.cancelSketchCameraTransition()
  const camControls = kclManager.sceneInfra.camControls
  try {
    // Disconnect retires the scene before its sketch finishes exiting.
    // Only a live scene can restore the camera or execute the edited model.
    if (context.isSceneCurrent?.() === false) return
    camControls.syncDirection = 'clientToEngine'

    if (store.cameraProjection?.current === 'perspective') {
      await camControls.snapToPerspectiveBeforeHandingBackControlToEngine()
    } else {
      await camControls.disableSketchMode()
    }

    if (context.isSceneCurrent?.() === false) return
    camControls.syncDirection = 'engineToClient'

    // TODO: Re-evaluate if this pause/play logic is needed.
    // TODO: Do I need this video element?
    store.videoElement?.pause()

    // Undo the whole insertion, including any face tags, only if the generated source is unchanged.
    if (
      newSketchSource &&
      kclManager.path === newSketchSource.path &&
      kclManager.code === newSketchSource.empty
    ) {
      kclManager.updateCodeEditor(newSketchSource.before)
    }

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
    kclManager.sceneInfra.stop()
  }
}

export const beginSketch = async ({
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
  newSketchSource?: ModelingMachineContext['newSketchSource']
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
        new Error('Could not get details for the selected primitive face.')
      )
    }
    const { origin, z_axis, y_axis } = faceInfo
    result = {
      type: 'extrudeFace',
      faceId: primitiveFaceSelection.entityId,
      faceInfo: { type: 'primitiveFace' },
      position: [origin.x, origin.y, origin.z].map(
        (coordinate) => coordinate / kclManager.sceneInfra.baseUnitMultiplier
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

  const before = kclManager.code
  const path = kclManager.path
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
      return reject(new Error('Could not resolve the selected legacy face.'))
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

    const empty = recast(legacySketchBlock.modifiedAst, wasmInstance)
    const sketch = await enterSketchSolveFromSketchBlockArtifact({
      sketchBlockArtifact,
      kclManager,
      rustContext,
      engineCommandManager,
      projectRef,
      wasmInstance,
      signal,
    })
    return {
      ...sketch,
      newSketchSource: err(empty) ? undefined : { path, before, empty },
    }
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
  const fork = await rustContext.forkForSketch?.()
  // A fresh engine assigns its own IDs. Faces with a source path
  // already have a fallback in findSceneObjectForPlaneSelection.
  if (fork && (result.type === 'offsetPlane' || primitiveFace)) {
    const previous =
      result.type === 'offsetPlane' ? result.planeId : primitiveFace?.solidId
    if (previous && !fork.artifactGraph.has(previous)) {
      const key = artifactKey(kclManager.artifactGraph, previous)
      const matches = key
        ? [...fork.artifactGraph.keys()].filter(
            (id) => artifactKey(fork.artifactGraph, id) === key
          )
        : []
      if (matches.length !== 1)
        return reject(
          new Error(
            'Could not identify the selected geometry in the sketch model.'
          )
        )
      if (result.type === 'offsetPlane')
        result = { ...result, planeId: matches[0] }
      else if (primitiveFace) primitiveFace.solidId = matches[0]
    }
  }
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
      error instanceof Error ? error : new Error('Failed to create sketch')
    )
  }

  const id = result.type === 'extrudeFace' ? result.faceId : result.planeId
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
    newSketchSource: {
      path,
      before,
      empty: newSketchResult.kclSource.text,
    },
  }
}

export const editSketch = async ({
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
