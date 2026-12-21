import type { PickWindow } from '@src/lib/areaSelection/picking'
import { Matrix4, Vector4, type Camera, type Mesh } from 'three'

/** A visible fragment is enough for crossing. Containment includes the occluded and offscreen vertices too. */
export function containedByWindow(
  mesh: Mesh,
  camera: Camera,
  rect: PickWindow,
  source: Mesh = mesh
) {
  source.updateWorldMatrix(true, false)
  const transform = new Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(source.matrixWorld)
  const point = new Vector4()
  const { attributes, index } = mesh.geometry
  const line = attributes.instanceStart && attributes.instanceEnd
  const positions = line
    ? [attributes.instanceStart, attributes.instanceEnd]
    : [attributes.position]
  for (const attr of positions) {
    if (!attr?.count) return false
    const indices = line ? null : index
    const count = indices?.count ?? attr.count
    for (let i = 0; i < count; i++) {
      const n = indices ? indices.getX(i) : i
      point
        .set(attr.getX(n), attr.getY(n), attr.getZ(n), 1)
        .applyMatrix4(transform)
      if (point.w <= 0 || Math.abs(point.z) > point.w) return false
      const x = (point.x / point.w + 1) / 2,
        y = (1 - point.y / point.w) / 2
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom)
        return false
    }
  }
  return true
}
