import { MathUtils, OrthographicCamera, PerspectiveCamera, Quaternion, Spherical, Vector3 } from 'three'
import { connectCameraInput } from './camera-input.ts'
import type { PointerPosition } from './camera-input.ts'
import type { CameraSettings } from './camera-settings.ts'

const verticalFov = 42
const tanHalfFov = Math.tan(MathUtils.degToRad(verticalFov / 2))
const worldUp = new Vector3(0, 1, 0)
const defaultDirection = new Vector3(1, .75, 1.3).normalize()

export function createModelCamera(canvas: HTMLCanvasElement, initial: CameraSettings, draw: () => void) {
  const perspective = new PerspectiveCamera(verticalFov, 1, .001, 1000)
  const orthographic = new OrthographicCamera(-1, 1, 1, -1, .001, 1000)
  const target = new Vector3()
  const offset = defaultDirection.clone().multiplyScalar(3)
  const up = worldUp.clone()
  let halfHeight = offset.length() * tanHalfFov
  let aspect = 1
  let modelRadius = 1
  let settings = initial
  function active() { return settings.projection === 'perspective' ? perspective : orthographic }

  function project() {
    const camera = active()
    const distance = offset.length()
    camera.near = Math.max(.0000001, Math.min(modelRadius, distance) / 1000)
    camera.far = Math.max(distance * 4, distance + modelRadius * 150)
    camera.position.copy(target).add(offset)
    camera.up.copy(up)
    camera.lookAt(target)
    perspective.aspect = aspect
    orthographic.left = -halfHeight * aspect
    orthographic.right = halfHeight * aspect
    orthographic.top = halfHeight
    orthographic.bottom = -halfHeight
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    draw()
  }

  function trackball(point: PointerPosition) {
    const bounds = canvas.getBoundingClientRect()
    const radius = Math.max(1, Math.min(bounds.width, bounds.height) / 2)
    const x = (point.clientX - bounds.left - bounds.width / 2) / radius
    const y = -(point.clientY - bounds.top - bounds.height / 2) / radius
    const square = x * x + y * y
    const z = square <= .5 ? Math.sqrt(1 - square) : .5 / Math.sqrt(square)
    return new Vector3(x, y, z).normalize().applyQuaternion(active().quaternion)
  }

  function rotate(from: PointerPosition, to: PointerPosition) {
    if (settings.orbit === 'spherical') {
      const angularScale = 2 * Math.PI / Math.max(canvas.clientHeight, 1)
      const direction = new Spherical().setFromVector3(offset)
      direction.theta -= (to.clientX - from.clientX) * angularScale
      direction.phi -= (to.clientY - from.clientY) * angularScale
      offset.setFromSpherical(direction.makeSafe())
    } else {
      const rotation = new Quaternion().setFromUnitVectors(trackball(to), trackball(from))
      offset.applyQuaternion(rotation)
      up.applyQuaternion(rotation)
    }
    project()
  }

  function unitsPerPixel(distance = offset.length()) {
    const visibleHeight = settings.projection === 'perspective' ? distance * tanHalfFov : halfHeight
    return 2 * visibleHeight / Math.max(canvas.clientHeight, 1)
  }

  const disconnect = connectCameraInput(canvas, () => settings, {
    rotate,
    pan(x, y) {
      const scale = unitsPerPixel()
      target.add(new Vector3(-x * scale, y * scale, 0).applyQuaternion(active().quaternion))
      project()
    },
    zoom(factor) {
      const minimum = Math.min(modelRadius, 1) * .005
      const maximum = modelRadius * 1000
      if (settings.projection === 'orthographic') halfHeight = MathUtils.clamp(halfHeight * factor, minimum, maximum)
      else offset.setLength(MathUtils.clamp(offset.length() * factor, minimum, maximum))
      project()
    },
  })

  return {
    get active() { return active() },
    unitsPerPixel,
    resize(width: number, height: number) {
      if (width <= 0 || height <= 0) return
      aspect = width / height
      project()
    },
    fit(center: Vector3, radius: number) {
      modelRadius = Math.max(radius, .000001)
      target.copy(center)
      const angle = Math.atan(Math.min(1, aspect) * tanHalfFov)
      offset.setLength(modelRadius * 1.12 / Math.sin(angle))
      halfHeight = offset.length() * tanHalfFov
      project()
    },
    update(value: CameraSettings) {
      if (settings.projection !== value.projection) {
        if (value.projection === 'orthographic') halfHeight = offset.length() * tanHalfFov
        else offset.setLength(halfHeight / tanHalfFov)
      }
      if (value.orbit === 'spherical') up.copy(worldUp)
      settings = value
      canvas.style.touchAction = value.touch ? 'none' : 'auto'
      project()
    },
    dispose: disconnect,
  }
}
