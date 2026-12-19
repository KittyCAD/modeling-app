import type { Group, Mesh, OrthographicCamera, Vector3 } from 'three'
import { PerspectiveCamera } from 'three'

const fudgeFactor = 72.66985970437086

export const orthoScale = (cam: OrthographicCamera | PerspectiveCamera) =>
  (0.55 * fudgeFactor) / cam.zoom / window.innerHeight

export const perspScale = (cam: PerspectiveCamera, group: Group | Mesh) =>
  (group.position.distanceTo(cam.position) * cam.fov * fudgeFactor) /
  4000 /
  window.innerHeight // TODO at least this should be using canvas.clientHeight

export function quaternionFromUpNForward(up: Vector3, forward: Vector3) {
  const dummyCam = new PerspectiveCamera()
  dummyCam.up.copy(up)
  dummyCam.position.copy(forward)
  dummyCam.lookAt(0, 0, 0)
  dummyCam.updateMatrix()
  return dummyCam.quaternion.clone()
}
