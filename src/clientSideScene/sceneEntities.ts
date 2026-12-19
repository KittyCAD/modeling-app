import type { Object3D, Quaternion } from 'three'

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
import type { KclManager } from '@src/lang/KclManager'

import type RustContext from '@src/lib/rustContext'
import type { SettingsType } from '@src/lib/settings/initialSettings'
import { Themes, getResolvedTheme } from '@src/lib/theme'
import { reject, reportRejection } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import type { CommandBarActorType } from '@src/machines/commandBarMachine'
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

// This singleton Class is responsible for all of the things the user sees and interacts with.
// That mostly mean sketch elements.
// Cameras, controls, raycasters, etc are handled by sceneInfra
export class SceneEntities {
  readonly engineCommandManager: ConnectionManager
  readonly sceneInfra: SceneInfra
  readonly kclManager: KclManager
  readonly rustContext: RustContext
  commandBarActor: CommandBarActorType
  activeSegments: { [key: string]: Group } = {}
  readonly intersectionPlane: Mesh
  readonly sketchSolveGroup: Group
  axisGroup: Group | null = null
  currentSketchQuaternion: Quaternion | null = null
  getSettings: () => SettingsType

  constructor(
    engineCommandManager: ConnectionManager,
    sceneInfra: SceneInfra,
    kclManager: KclManager,
    rustContext: RustContext,
    commandBarActor: CommandBarActorType,
    getSettings: typeof this.getSettings
  ) {
    this.engineCommandManager = engineCommandManager
    this.sceneInfra = sceneInfra
    this.kclManager = kclManager
    this.rustContext = rustContext
    this.commandBarActor = commandBarActor
    this.getSettings = getSettings
    this.intersectionPlane = SceneEntities.createIntersectionPlane(
      this.sceneInfra
    )
    this.sketchSolveGroup = SceneEntities.createSketchSolveGroup(
      this.sceneInfra
    )
    this.sceneInfra.camControls.cameraChange.add(this.refreshCamera)
    this.sceneInfra.baseUnitChange.add(this.refreshCamera)
  }

  /**
   * Initialize the intersection plane orientation and position from a modeling plane result
   * produced by the 'animate-to-sketch-solve' step
   */
  initSketchSolveEntityOrientation(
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
    this.currentSketchQuaternion = quaternion
    this.intersectionPlane.setRotationFromQuaternion(quaternion)
    this.intersectionPlane.position.copy(new Vector3(...origin))

    this.sketchSolveGroup.setRotationFromQuaternion(quaternion)
    this.sketchSolveGroup.position.copy(new Vector3(...origin))

    this.createSketchAxis(zAxis, yAxis, origin)
  }

  private disposed = false
  private refreshCamera = () => {
    this.onCamChange().catch(reportRejection)
  }

  /** Release geometry and subscriptions acquired by this manager when its borrowed scene outlives it. */
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.sceneInfra.camControls.cameraChange.remove(this.refreshCamera)
    this.sceneInfra.baseUnitChange.remove(this.refreshCamera)
    this.tearDownSketch({ removeAxis: true })
    disposeGroupChildren(this.sketchSolveGroup)
    this.sketchSolveGroup.removeFromParent()
    this.intersectionPlane.removeFromParent()
    this.intersectionPlane.geometry.dispose()
    const materials = isArray(this.intersectionPlane.material)
      ? this.intersectionPlane.material
      : [this.intersectionPlane.material]
    materials.forEach((material) => material.dispose())
  }

  onCamChange = async () => {
    if (this.disposed) return
    if (this.axisGroup) {
      const factor = this.sceneInfra.getClientSceneScaleFactor(this.axisGroup)
      const x = this.axisGroup.getObjectByName(X_AXIS)
      x?.scale.set(1, factor, 1)
      const y = this.axisGroup.getObjectByName(Y_AXIS)
      y?.scale.set(factor, 1, 1)
      this.updateSketchGrid()
    }
  }

  private static createIntersectionPlane(sceneInfra: SceneInfra) {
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
  private static createSketchSolveGroup(sceneInfra: SceneInfra) {
    const group = new Group()
    group.userData = { type: SKETCH_SOLVE_GROUP }
    group.name = SKETCH_SOLVE_GROUP
    group.layers.set(SKETCH_LAYER)
    sceneInfra.scene.add(group)
    return group
  }

  createSketchAxis(
    forward: [number, number, number],
    up: [number, number, number],
    sketchPosition?: [number, number, number]
  ) {
    this.removeSketchGrid()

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

    this.axisGroup = new Group()
    const gridRenderer = new InfiniteGridRenderer()

    const factor = this.sceneInfra.getClientSceneScaleFactor(this.axisGroup)
    xAxisMesh?.scale.set(1, factor, 1)
    yAxisMesh?.scale.set(factor, 1, 1)

    this.axisGroup.add(xAxisMesh, yAxisMesh, gridRenderer)
    if (this.currentSketchQuaternion) {
      this.axisGroup.setRotationFromQuaternion(this.currentSketchQuaternion)
    }

    this.axisGroup.userData = { type: AXIS_GROUP }
    this.axisGroup.name = AXIS_GROUP
    this.axisGroup.layers.set(SKETCH_LAYER)
    this.axisGroup.traverse((child) => {
      child.layers.set(SKETCH_LAYER)
    })

    const quat = quaternionFromUpNForward(
      new Vector3(...up),
      new Vector3(...forward)
    )
    this.axisGroup.setRotationFromQuaternion(quat)
    if (sketchPosition) {
      this.axisGroup.position.set(...sketchPosition)
    }
    this.sceneInfra.scene.add(this.axisGroup)

    this.updateSketchGrid()
  }

  updateSketchGrid() {
    const gridRenderer = this.axisGroup?.children.find(
      (child) => child instanceof InfiniteGridRenderer
    )
    const settings = this.getSettings?.()
    const showSketchGrid = settings?.modeling.showSketchGrid.current ?? false
    const xAxis = this.axisGroup?.getObjectByName(X_AXIS)
    const yAxis = this.axisGroup?.getObjectByName(Y_AXIS)
    setAxisVisualVisibility(xAxis, showSketchGrid)
    setAxisVisualVisibility(yAxis, showSketchGrid)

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

    const camera = this.sceneInfra.camControls.camera
    const viewportSize = this.sceneInfra.renderer.getDrawingBufferSize(
      new Vector2()
    )
    // Choose grid colors based on app theme: dark = existing colors, light = subtle gray
    const isLight = getResolvedTheme(this.sceneInfra.theme) === Themes.Light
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

  removeSketchGrid() {
    if (!this.axisGroup) return
    this.sceneInfra.scene.remove(this.axisGroup)
    disposeGroupChildren(this.axisGroup)
    this.axisGroup = null
  }

  tearDownSketch({ removeAxis = true }: { removeAxis?: boolean }) {
    if (removeAxis) this.removeSketchGrid()
    this.sceneInfra.camControls.enableRotate = true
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
  async getFaceDetails(entityId: string): Promise<GetSketchModePlane> {
    const renderer = this.sceneInfra.localRenderer
    if (renderer) {
      const frame = renderer.getSketchFrame(entityId)
      if (frame) return frame
      const artifact = this.kclManager.artifactGraph.get(entityId)
      if (artifact?.type === 'plane' && artifact.planeInfo) {
        const { origin, xAxis, yAxis, zAxis } = artifact.planeInfo
        return { origin, x_axis: xAxis, y_axis: yAxis, z_axis: zAxis }
      }
    }

    // Some planar faces need the engine to change their parameterization
    // before computing the sketch frame. The current model must still be live.
    if (renderer && !this.engineCommandManager.isReady) {
      return reject(new Error('The sketch frame is unavailable for this face.'))
    }
    const enabled = await this.engineCommandManager.sendSceneCommand({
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
    const enableResponse = isArray(enabled) ? enabled[0] : enabled
    if (!enableResponse?.success) {
      return reject(new Error('Could not enter sketch mode on this face.'))
    }

    try {
      const response = await this.engineCommandManager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: uuidv4(),
        cmd: { type: 'get_sketch_mode_plane' },
      })
      const singleResponse = isArray(response) ? response[0] : response
      if (singleResponse && isModelingResponse(singleResponse)) {
        const result = singleResponse.resp.data.modeling_response
        if (result.type === 'get_sketch_mode_plane') return result.data
      }
      return reject(
        new Error('The engine did not return a sketch frame for this face.')
      )
    } finally {
      await this.engineCommandManager.sendSceneCommand({
        type: 'modeling_cmd_req',
        cmd_id: uuidv4(),
        cmd: { type: 'sketch_mode_disable' },
      })
    }
  }
}
