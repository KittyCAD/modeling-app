import type { Object3D } from 'three'

import {
  BoxGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector2,
  Vector3,
} from 'three'

import type { GetSketchModePlane } from '@kittycad/lib'
import { isModelingResponse } from '@src/lib/kcSdkGuards'
import { uuidv4 } from '@src/lib/utils'

import { quaternionFromUpNForward } from '@src/clientSideScene/helpers'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'

import { InfiniteGridRenderer } from '@src/clientSideScene/InfiniteGridRenderer'
import { getGridScaleFactor } from '@src/clientSideScene/gridUtils'
import { disposeGroupChildren } from '@src/clientSideScene/sceneHelpers'
import {
  AXIS_GROUP,
  INTERSECTION_PLANE_LAYER,
  RAYCASTABLE_PLANE,
  SKETCH_LAYER,
  SKETCH_SOLVE_GROUP,
  X_AXIS,
  Y_AXIS,
} from '@src/clientSideScene/sceneUtils'

import type { SettingsType } from '@src/lib/settings/initialSettings'
import { Themes, getResolvedTheme } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import type {
  DefaultPlane,
  ExtrudeFacePlane,
  OffsetPlane,
} from '@src/machines/modelingSharedTypes'

import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

function setAxisVisualVisibility(axis: Object3D | undefined, visible: boolean) {
  if (
    !(axis instanceof Mesh) ||
    !(axis.material instanceof MeshBasicMaterial)
  ) {
    return
  }

  // Keep the mesh raycastable while hiding only its rendered material.
  axis.visible = true
  axis.material.visible = visible
}

export function setSketchAxesVisible(axes: Group | null, visible: boolean) {
  setAxisVisualVisibility(axes?.getObjectByName(X_AXIS), visible)
  setAxisVisualVisibility(axes?.getObjectByName(Y_AXIS), visible)
}

/** Geometry and subscriptions owned by one interaction with a scene. */
export function createSceneEntities(
  sceneInfra: SceneInfra,
  engineCommandManager: Pick<ConnectionManager, 'sendSceneCommand'>,
  getSettings: () => SettingsType
) {
  const intersectionPlane = createIntersectionPlane(sceneInfra)
  const sketchSolveGroup = createSketchSolveGroup(sceneInfra)
  let axisGroup: Group | null = null
  let disposed = false
  function refreshCamera() {
    entities.onCamChange().catch(reportRejection)
  }
  /**
   * Initialize the intersection plane orientation and position from a modeling plane result
   * produced by the 'animate-to-sketch-solve' step
   */
  function initSketchSolveEntityOrientation(
    plane: DefaultPlane | OffsetPlane | ExtrudeFacePlane
  ) {
    const yAxis = plane.yAxis
    const zAxis = plane.zAxis
    const origin =
      plane.type === 'defaultPlane'
        ? ([0, 0, 0] as [number, number, number])
        : plane.position

    const quaternion = quaternionFromUpNForward(
      new Vector3(...yAxis),
      new Vector3(...zAxis)
    )
    intersectionPlane.setRotationFromQuaternion(quaternion)
    intersectionPlane.position.copy(new Vector3(...origin))

    sketchSolveGroup.setRotationFromQuaternion(quaternion)
    sketchSolveGroup.position.copy(new Vector3(...origin))

    createSketchAxis(zAxis, yAxis, origin)
  }

  /** Release geometry and subscriptions acquired by this manager when its borrowed scene outlives it. */
  function dispose() {
    if (disposed) return
    disposed = true
    sceneInfra.camControls.cameraChange.remove(refreshCamera)
    sceneInfra.baseUnitChange.remove(refreshCamera)
    tearDownSketch({ removeAxis: true })
    disposeGroupChildren(sketchSolveGroup)
    sketchSolveGroup.removeFromParent()
    intersectionPlane.removeFromParent()
    intersectionPlane.geometry.dispose()
    intersectionPlane.material.dispose()
  }

  async function onCamChange() {
    if (disposed) return
    if (axisGroup) {
      const factor = sceneInfra.getClientSceneScaleFactor(axisGroup)
      const x = axisGroup.getObjectByName(X_AXIS)
      x?.scale.set(1, factor, 1)
      const y = axisGroup.getObjectByName(Y_AXIS)
      y?.scale.set(factor, 1, 1)
      updateSketchGrid()
    }
  }

  function createIntersectionPlane(sceneInfra: SceneInfra) {
    const hundredM = 100_0000
    const planeGeometry = new PlaneGeometry(hundredM, hundredM)
    const planeMaterial = new MeshBasicMaterial({
      color: 0xff0000,
      side: DoubleSide,
      transparent: true,
      opacity: 0.5,
    })
    const intersectionPlane = new Mesh(planeGeometry, planeMaterial)
    intersectionPlane.userData = { type: RAYCASTABLE_PLANE }
    intersectionPlane.name = RAYCASTABLE_PLANE
    intersectionPlane.layers.set(INTERSECTION_PLANE_LAYER)
    sceneInfra.scene.add(intersectionPlane)
    return intersectionPlane
  }
  function createSketchSolveGroup(sceneInfra: SceneInfra) {
    const group = new Group()
    group.userData = { type: SKETCH_SOLVE_GROUP }
    group.name = SKETCH_SOLVE_GROUP
    group.layers.set(SKETCH_LAYER)
    sceneInfra.scene.add(group)
    return group
  }

  function createSketchAxis(
    forward: [number, number, number],
    up: [number, number, number],
    sketchPosition?: [number, number, number]
  ) {
    removeSketchGrid()

    const baseXColor = 0x000055
    const baseYColor = 0x550000
    const axisPixelWidth = 1.6
    const xAxisGeometry = new BoxGeometry(100000, axisPixelWidth, 0.01)
    const yAxisGeometry = new BoxGeometry(axisPixelWidth, 100000, 0.01)
    const xAxisMaterial = new MeshBasicMaterial({
      color: baseXColor,
      depthTest: false,
    })
    const yAxisMaterial = new MeshBasicMaterial({
      color: baseYColor,
      depthTest: false,
    })
    const xAxisMesh = new Mesh(xAxisGeometry, xAxisMaterial)
    const yAxisMesh = new Mesh(yAxisGeometry, yAxisMaterial)
    xAxisMesh.renderOrder = -2
    yAxisMesh.renderOrder = -1

    xAxisMesh.userData = {
      type: X_AXIS,
      baseColor: baseXColor,
      isSelected: false,
    }
    yAxisMesh.userData = {
      type: Y_AXIS,
      baseColor: baseYColor,
      isSelected: false,
    }
    xAxisMesh.name = X_AXIS
    yAxisMesh.name = Y_AXIS

    axisGroup = new Group()
    const gridRenderer = new InfiniteGridRenderer()

    const factor = sceneInfra.getClientSceneScaleFactor(axisGroup)
    xAxisMesh?.scale.set(1, factor, 1)
    yAxisMesh?.scale.set(factor, 1, 1)

    axisGroup.add(xAxisMesh, yAxisMesh, gridRenderer)
    axisGroup.userData = { type: AXIS_GROUP }
    axisGroup.name = AXIS_GROUP
    axisGroup.layers.set(SKETCH_LAYER)
    axisGroup.traverse((child) => {
      child.layers.set(SKETCH_LAYER)
    })

    const quat = quaternionFromUpNForward(
      new Vector3(...up),
      new Vector3(...forward)
    )
    axisGroup.setRotationFromQuaternion(quat)
    if (sketchPosition) {
      axisGroup.position.set(...sketchPosition)
    }
    sceneInfra.scene.add(axisGroup)

    updateSketchGrid()
  }

  function updateSketchGrid() {
    const gridRenderer = axisGroup?.children.find(
      (child) => child instanceof InfiniteGridRenderer
    )
    const settings = getSettings()
    const showSketchGrid = settings?.modeling.showSketchGrid.current ?? false
    setSketchAxesVisible(axisGroup, showSketchGrid)
    if (!gridRenderer) {
      return
    }
    if (!settings) {
      gridRenderer.visible = false
      console.error('Settings not available for grid update')
      return
    }
    if (!showSketchGrid) {
      gridRenderer.visible = false
      return
    }

    const majorGridSpacing = settings.modeling.majorGridSpacing.current ?? 1
    const minorGridsPerMajor = settings.modeling.minorGridsPerMajor.current ?? 4

    const camera = sceneInfra.camControls.camera
    const viewportSize = sceneInfra.renderer.getDrawingBufferSize(new Vector2())
    // Choose grid colors based on app theme: dark = existing colors, light = subtle gray
    const isLight = getResolvedTheme(sceneInfra.theme) === Themes.Light
    const majorColor: [number, number, number, number] = isLight
      ? [0.3, 0.3, 0.3, 1.0]
      : [0.7, 0.7, 0.7, 1.0]
    const minorColor: [number, number, number, number] = isLight
      ? [0.2, 0.2, 0.2, 1.0]
      : [0.9, 0.9, 0.9, 1.0]

    const pixelsPerBaseUnit = gridRenderer.getPixelsPerBaseUnit(camera, [
      viewportSize.x,
      viewportSize.y,
    ])
    const fixedSizeGrid = settings.modeling.fixedSizeGrid.current
    const gridScaleFactor = getGridScaleFactor({
      majorGridSpacing,
      pixelsPerBaseUnit,
      fixedSizeGrid,
    })
    gridRenderer.update(camera, pixelsPerBaseUnit, gridScaleFactor, {
      majorGridSpacing,
      minorGridsPerMajor,
      majorColor,
      minorColor,
      fixedSizeGrid,
    })
  }

  function removeSketchGrid() {
    if (!axisGroup) return
    sceneInfra.scene.remove(axisGroup)
    disposeGroupChildren(axisGroup)
    axisGroup = null
  }

  function tearDownSketch({ removeAxis = true }: { removeAxis?: boolean }) {
    if (removeAxis) removeSketchGrid()
    sceneInfra.camControls.enableRotate = true
  }

  /**
   * Retrieves orientation details for a given entity representing a face (brep face or default plane).
   * This function asynchronously fetches and returns the origin, x-axis, y-axis, and z-axis details
   * for a specified entity ID. It is primarily used to obtain the orientation of a face in the scene,
   * which is essential for calculating the correct positioning and alignment of the client side sketch.
   *
   * @param  entityId - The ID of the entity for which orientation details are being fetched.
   * @returns A promise that resolves with the orientation details of the face.
   */
  async function getFaceDetails(entityId: string): Promise<GetSketchModePlane> {
    // TODO mode engine connection to allow batching returns and batch the following
    await engineCommandManager.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: {
        type: 'enable_sketch_mode',
        adjust_camera: false,
        animated: false,
        ortho: false,
        entity_id: entityId,
      },
    })
    let resp = await engineCommandManager.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'get_sketch_mode_plane' },
    })

    if (!resp) {
      console.warn('No response')
      return {} as GetSketchModePlane
    }

    if (isArray(resp)) {
      resp = resp[0]
    }
    const singleResp = resp
    let faceInfo: GetSketchModePlane | undefined
    if (isModelingResponse(singleResp)) {
      const mr = singleResp.resp.data.modeling_response
      if (mr?.type === 'get_sketch_mode_plane') {
        faceInfo = mr.data
      }
    }
    await engineCommandManager.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: { type: 'sketch_mode_disable' },
    })
    return (
      faceInfo ?? {
        origin: { x: 0, y: 0, z: 0 },
        x_axis: { x: 1, y: 0, z: 0 },
        y_axis: { x: 0, y: 1, z: 0 },
        z_axis: { x: 0, y: 0, z: 1 },
      }
    )
  }

  const entities = {
    intersectionPlane,
    sketchSolveGroup,
    initSketchSolveEntityOrientation,
    updateSketchGrid,
    removeSketchGrid,
    tearDownSketch,
    getFaceDetails,
    onCamChange,
    dispose,
  }
  sceneInfra.camControls.cameraChange.add(refreshCamera)
  sceneInfra.baseUnitChange.add(refreshCamera)
  return entities
}
export type SceneEntities = ReturnType<typeof createSceneEntities>
