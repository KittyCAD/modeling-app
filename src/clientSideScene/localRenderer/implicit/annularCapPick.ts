import { Vector3, WebGPUCoordinateSystem, type Camera } from 'three'
import type { ImplicitAnnularCaps } from '@src/lib/engineConnection/implicitTransport'

// Stay clear of trim seams and the ray marcher's surface tolerance.
const CAP_CLEARANCE_MM = 0.02

/** Classify only the entry cap of the field body that won the pixel. */
export function implicitAnnularCapAtPixel(
  camera: Camera,
  ndc: readonly [number, number],
  annulus: ImplicitAnnularCaps
) {
  if (
    !camera.reversedDepth ||
    camera.coordinateSystem !== WebGPUCoordinateSystem
  )
    return
  const enginePoint = (position: Vector3) =>
    new Vector3(position.x, -position.z, position.y).multiplyScalar(1000)
  // The field renderer uses WebGPU with reversed depth.
  const origin = enginePoint(new Vector3(...ndc, 1).unproject(camera))
  const direction = enginePoint(new Vector3(...ndc, 0.5).unproject(camera))
    .sub(origin)
    .normalize()
  for (const cap of annulus.caps) {
    const normal = new Vector3(...cap.outward)
    const center = new Vector3(...cap.center_mm)
    const fromCenter = origin.clone().sub(center)
    const height = fromCenter.dot(normal)
    const facing = -direction.dot(normal)
    if (height <= CAP_CLEARANCE_MM || facing <= 1e-6) continue
    const offset = fromCenter.addScaledVector(direction, height / facing)
    const radius = offset.length()
    if (
      radius > annulus.inner_radius_mm + CAP_CLEARANCE_MM &&
      radius < annulus.outer_radius_mm - CAP_CLEARANCE_MM
    )
      return cap.face_id
  }
}
