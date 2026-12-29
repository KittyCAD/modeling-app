import type { CameraControls } from '@src/clientSideScene/CameraControls'
import type ThreeDconnexion from '@3dconnexion/3dconnexionjs/build/3dconnexion.module.js'
import {
  type Box3,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
} from 'three'

const CONNECT_ERROR =
  'Cannot connect to the local 3Dconnexion service. Install or restart 3DxWare, allow local network access, and check that its local certificate is trusted.'

const FRAMING_EPSILON = 1e-6

type Extents = [number, number, number, number, number, number]
type Position = [number, number, number]

export type SpaceMouseCameraControls = Pick<
  CameraControls,
  | 'camera'
  | 'target'
  | 'domElement'
  | 'localCameraMode'
  | 'canRotate'
  | 'enablePan'
  | 'enableZoom'
  | 'isDragging'
  | 'isFovAnimationInProgress'
  | 'cameraChange'
  | 'onCameraChange'
  | 'recordManualFraming'
>

export type SpaceMouseScene = {
  getBounds: () => Box3 | undefined
  getSelectionBounds: () => Box3 | undefined
}

export class DriverSpaceMouseController {
  private spaceMouse: ThreeDconnexion | null = null
  private disposed = false
  private driverReady = false
  private moving = false
  private frame: number | undefined
  private finishConnecting: ((result?: Error) => void) | undefined
  private cameraSync: 'current' | 'changed' | 'refresh-requested' = 'current'
  private applyingDriverUpdate = false
  private readonly removeCameraChangeListener: () => void

  constructor(
    private readonly controls: SpaceMouseCameraControls,
    private readonly scene: SpaceMouseScene,
    private readonly onDisconnected: (reason: string) => void
  ) {
    this.removeCameraChangeListener = controls.cameraChange.add(() => {
      if (!this.applyingDriverUpdate) this.cameraSync = 'changed'
    })
    controls.domElement.addEventListener('blur', this.pauseFrames)
    controls.domElement.addEventListener('focus', this.resumeFrames)
    window.addEventListener('blur', this.pauseFrames)
    window.addEventListener('focus', this.resumeFrames)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
  }

  connect(timeoutMs = 5000): Promise<undefined | Error> {
    if (this.disposed) {
      return Promise.resolve(new Error('SpaceMouse connection cancelled.'))
    }

    // A live websocket is insufficient: wait for the navigation controller.
    return new Promise<undefined | Error>((resolve) => {
      const timeout = setTimeout(
        () => finish(new Error(CONNECT_ERROR)),
        timeoutMs
      )
      const finish = (error?: Error) => {
        clearTimeout(timeout)
        if (this.finishConnecting === finish) this.finishConnecting = undefined
        resolve(error)
      }
      this.finishConnecting = finish

      import('@3dconnexion/3dconnexionjs/build/3dconnexion.module.js')
        .then(({ default: Driver }) => {
          if (this.finishConnecting !== finish) return
          this.spaceMouse = new Driver(this)
          if (!this.spaceMouse.connect()) finish(new Error(CONNECT_ERROR))
        })
        .catch((error: unknown) => {
          if (this.finishConnecting !== finish) return
          finish(error instanceof Error ? error : new Error(String(error)))
        })
    })
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.removeCameraChangeListener()
    this.onStopMotion()
    this.finishConnecting?.(new Error('SpaceMouse connection cancelled.'))
    this.closeDriver()
    this.controls.domElement.removeEventListener('blur', this.pauseFrames)
    this.controls.domElement.removeEventListener('focus', this.resumeFrames)
    window.removeEventListener('blur', this.pauseFrames)
    window.removeEventListener('focus', this.resumeFrames)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
  }

  private closeDriver() {
    try {
      this.spaceMouse?.delete3dmouse()
      this.spaceMouse?.close()
    } catch (error) {
      console.warn('Unable to close the 3Dconnexion session.', error)
    }
  }

  private isViewportActive() {
    return (
      !this.disposed &&
      this.controls.localCameraMode &&
      document.hasFocus() &&
      !document.hidden &&
      document.activeElement === this.controls.domElement
    )
  }

  private canNavigate() {
    return (
      this.isViewportActive() &&
      this.cameraSync === 'current' &&
      !this.isCameraBusy()
    )
  }

  private isCameraBusy() {
    return this.controls.isDragging || this.controls.isFovAnimationInProgress
  }

  private onVisibilityChange = () => {
    if (document.hidden) this.pauseFrames()
    else this.resumeFrames()
  }

  private render = (time: number) => {
    this.frame = undefined
    if (!this.moving || !this.isViewportActive()) return
    if (this.driverReady && !this.isCameraBusy()) {
      if (this.cameraSync === 'changed') {
        this.cameraSync = 'refresh-requested'
        // Interrupt a held gesture so Navlib re-reads the camera before moving it.
        this.spaceMouse?.update3dcontroller({ motion: false })
      } else {
        this.spaceMouse?.update3dcontroller({ frame: { time } })
      }
    }
    this.resumeFrames()
  }

  private resumeFrames = () => {
    if (this.moving && this.frame === undefined && this.isViewportActive()) {
      this.frame = window.requestAnimationFrame(this.render)
    }
  }

  private pauseFrames = () => {
    if (this.frame !== undefined) window.cancelAnimationFrame(this.frame)
    this.frame = undefined
  }

  onStartMotion() {
    this.moving = true
    this.resumeFrames()
  }

  onStopMotion() {
    this.moving = false
    this.pauseFrames()
  }

  onConnect() {
    // The SDK's initial HTTP request cannot be cancelled. Close a late session.
    if (this.disposed) {
      this.closeDriver()
      return
    }
    if (this.driverReady) {
      this.driverReady = false
      this.cameraSync = 'changed'
    }
    this.spaceMouse?.create3dmouse(
      this.controls.domElement,
      'Zoo Design Studio'
    )
  }

  onDisconnect(reason: string) {
    this.driverReady = false
    this.onStopMotion()
    const connecting = this.finishConnecting !== undefined
    this.finishConnecting?.(new Error(reason || CONNECT_ERROR))
    if (!this.disposed && !connecting)
      this.onDisconnected(reason || CONNECT_ERROR)
  }

  on3dmouseCreated() {
    if (this.disposed) {
      this.closeDriver()
      return
    }
    this.driverReady = true
    this.spaceMouse?.update3dcontroller({ frame: { timingSource: 1 } })
    this.finishConnecting?.()
  }

  getCoordinateSystem() {
    // Transform the client's Z-up world into Navlib's Y-up world.
    return [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]
  }

  getFrontView() {
    // Camera-to-world pose looking along positive Y, with Z up.
    return [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]
  }

  getModelExtents(): Extents {
    const bounds = this.scene.getBounds()
    if (bounds && !bounds.isEmpty()) return boxExtents(bounds)
    const target = this.controls.target
    return [
      target.x - 1,
      target.y - 1,
      target.z - 1,
      target.x + 1,
      target.y + 1,
      target.z + 1,
    ]
  }

  getUnitsToMeters() {
    return 0.001
  }

  getPerspective() {
    return this.controls.camera instanceof PerspectiveCamera
  }

  getViewMatrix() {
    const camera = this.controls.camera
    camera.updateMatrixWorld(true)
    if (this.isViewportActive() && !this.isCameraBusy()) {
      this.cameraSync = 'current'
    }
    return camera.matrixWorld.toArray()
  }

  getFov() {
    const camera = this.controls.camera
    return camera instanceof PerspectiveCamera
      ? (camera.fov * Math.PI) / 180
      : 0
  }

  getViewExtents(): Extents {
    const camera = this.controls.camera
    return camera instanceof OrthographicCamera
      ? [
          camera.left / camera.zoom,
          camera.bottom / camera.zoom,
          -camera.far,
          camera.right / camera.zoom,
          camera.top / camera.zoom,
          -camera.near,
        ]
      : [0, 0, 0, 0, 0, 0]
  }

  getViewFrustum(): Extents {
    const camera = this.controls.camera
    if (!(camera instanceof PerspectiveCamera)) return [0, 0, 0, 0, 0, 0]
    const top = camera.near * Math.tan((camera.fov * Math.PI) / 360)
    const right = top * camera.aspect
    return [-right, right, -top, top, camera.near, camera.far]
  }

  getFrameTime() {
    return performance.now()
  }
  getFrameTimingSource() {
    return 1
  }
  getViewRotatable() {
    return this.controls.canRotate
  }
  getLookAt() {
    return null
  }
  getViewTarget(): Position {
    return this.controls.target.toArray()
  }
  getPivotPosition(): Position {
    return this.getViewTarget()
  }
  getPointerPosition(): Position {
    return this.getViewTarget()
  }
  getSelectionEmpty() {
    return !this.scene.getSelectionBounds()
  }
  getSelectionExtents(): Extents {
    const bounds = this.scene.getSelectionBounds()
    return bounds ? boxExtents(bounds) : this.getModelExtents()
  }
  getSelectionAffine() {
    return new Matrix4().toArray()
  }
  getFloorPlane() {
    return [0, 0, 1, 0]
  }

  setMoving(moving: boolean) {
    if (moving) this.onStartMotion()
    else this.onStopMotion()
  }

  setViewMatrix(values: number[]) {
    if (
      !this.canNavigate() ||
      values.length !== 16 ||
      !values.every(Number.isFinite)
    )
      return
    const { camera, target } = this.controls
    const previousDistance = camera.position.distanceTo(target)
    const matrix = new Matrix4().fromArray(values)
    const position = new Vector3().setFromMatrixPosition(matrix)
    const rotation = new Quaternion().setFromRotationMatrix(matrix).normalize()
    if (!this.getViewRotatable() && camera.quaternion.angleTo(rotation) > 1e-6)
      return
    if (this.controls.enablePan || this.controls.enableZoom)
      camera.position.copy(position)
    if (this.getViewRotatable()) camera.quaternion.copy(rotation)
    // Project the old target onto the new view ray: pan moves it, orbit keeps
    // it fixed, and dolly changes the eye distance instead of dragging it along.
    const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
    const nextTarget = target.clone().sub(camera.position)
    const distance = Math.max(nextTarget.dot(forward), 0.001)
    nextTarget.copy(camera.position).addScaledVector(forward, distance)
    const framingChanged =
      target.distanceToSquared(nextTarget) > FRAMING_EPSILON ** 2 ||
      (camera instanceof PerspectiveCamera &&
        Math.abs(previousDistance - distance) > FRAMING_EPSILON)
    target.copy(nextTarget)
    camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion)
    this.cameraChanged(framingChanged)
  }

  setViewExtents(extents: Extents) {
    const camera = this.controls.camera
    if (
      !this.canNavigate() ||
      !this.controls.enableZoom ||
      !(camera instanceof OrthographicCamera)
    )
      return
    if (extents.length !== 6 || !extents.every(Number.isFinite)) return
    const height = extents[4] - extents[1]
    if (height <= 0) return
    // Keep the base frustum intact: resize and projection switching own it.
    const zoom = (camera.top - camera.bottom) / height
    const framingChanged = Math.abs(camera.zoom - zoom) > zoom * FRAMING_EPSILON
    camera.zoom = zoom
    this.cameraChanged(framingChanged)
  }

  setFov(fov: number) {
    const camera = this.controls.camera
    if (
      !this.canNavigate() ||
      !this.controls.enableZoom ||
      !(camera instanceof PerspectiveCamera)
    )
      return
    if (!Number.isFinite(fov) || fov <= 0 || fov >= Math.PI) return
    const degrees = (fov * 180) / Math.PI
    const framingChanged = Math.abs(camera.fov - degrees) > FRAMING_EPSILON
    camera.fov = degrees
    this.cameraChanged(framingChanged)
  }

  setTarget(position: Position) {
    if (
      !this.canNavigate() ||
      !this.controls.enablePan ||
      position.length !== 3 ||
      !position.every(Number.isFinite)
    )
      return
    const target = new Vector3().fromArray(position)
    // Move the eye with the target so its orientation remains consistent.
    const pan = target.clone().sub(this.controls.target)
    this.controls.camera.position.add(pan)
    this.controls.target.copy(target)
    this.cameraChanged(pan.lengthSq() > FRAMING_EPSILON ** 2)
  }

  private cameraChanged(framingChanged: boolean) {
    const camera = this.controls.camera
    camera.updateProjectionMatrix()
    this.applyingDriverUpdate = true
    try {
      if (framingChanged) this.controls.recordManualFraming()
      this.controls.onCameraChange()
      // onCameraChange also synchronizes orthographic depth and clipping.
      camera.updateMatrixWorld(true)
    } finally {
      this.applyingDriverUpdate = false
    }
  }

  // These properties are part of the SDK callback table even when unused.
  setTransaction(_transaction: number) {}
  setActiveCommand(_commandId: string) {}
  setPivotPosition(_data: unknown) {}
  setPivotVisible(_data: unknown) {}
  setLookFrom(_data: unknown) {}
  setLookDirection(_data: unknown) {}
  setLookAperture(_data: unknown) {}
  setSelectionOnly(_data: unknown) {}
  setSelectionAffine(_data: unknown) {}
  setKeyPress(_data: unknown) {}
  setKeyRelease(_data: unknown) {}
  setSettingsChanged(_data: unknown) {}
}

function boxExtents({ min, max }: Box3): Extents {
  return [min.x, min.y, min.z, max.x, max.y, max.z]
}
