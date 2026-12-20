import type { GetSketchModePlane } from '@kittycad/lib'
import type { KITTYCAD_GLTF_BREP } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { isArray } from '@src/lib/utils'
import { type Mesh, Vector3 } from 'three'

const AXIS_TOLERANCE = 1e-8

/** Read the analytic sketch frame and trimmed camera centre of an exported face. */
export function implicitSketchSupport(
  brep: KITTYCAD_GLTF_BREP,
  faceId: string,
  mesh: Mesh
): { plane: GetSketchModePlane; center: Vector3 } | undefined {
  const faces = brep.faces.filter(
    (face) => face.extras?.KITTYCAD?.uuid === faceId
  )
  if (faces.length !== 1) return
  const [surfaceIndex, orientation] = faces[0].surface
  const surface = brep.surfaces[surfaceIndex]
  // The implicit exporter writes the outward sketch frame on planar faces.
  if (surface?.type !== 'plane' || !surface.plane || orientation !== 1) return
  const { origin, xAxis, yAxis } = surface.plane
  if (
    ![origin, xAxis, yAxis].every(
      (v) => isArray(v) && v.length === 3 && v.every(Number.isFinite)
    )
  )
    return
  const x = engineVector(new Vector3(...xAxis))
  const y = engineVector(new Vector3(...yAxis))
  if (
    Math.abs(x.lengthSq() - 1) > AXIS_TOLERANCE ||
    Math.abs(y.lengthSq() - 1) > AXIS_TOLERANCE ||
    Math.abs(x.dot(y)) > AXIS_TOLERANCE
  )
    return

  const center = faceCenter(mesh)
  if (!center) return
  return {
    plane: {
      origin: engineVector(new Vector3(...origin)).multiplyScalar(1000),
      x_axis: x,
      y_axis: y,
      z_axis: new Vector3().crossVectors(x, y),
    },
    center: engineVector(center).multiplyScalar(1000),
  }
}

// glTF is Y-up in meters. The sketch and camera use Z-up and millimeters.
function engineVector(v: Vector3) {
  return v.set(v.x, -v.z, v.y)
}

// The trimmed triangles give a camera target, independent of the origin of
// the infinite analytic plane. The analytic frame remains the sketch support.
function faceCenter(mesh: Mesh): Vector3 | undefined {
  const positions = mesh.geometry.getAttribute('position')
  if (!positions || positions.itemSize !== 3) return
  const index = mesh.geometry.getIndex()
  const count = index?.count ?? positions.count
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const ab = new Vector3()
  const ac = new Vector3()
  const center = new Vector3()
  let doubledArea = 0
  mesh.updateWorldMatrix(true, false)
  const worldVertex = (point: Vector3, i: number) =>
    point
      .fromBufferAttribute(positions, index?.getX(i) ?? i)
      .applyMatrix4(mesh.matrixWorld)
  for (let i = 0; i + 2 < count; i += 3) {
    worldVertex(a, i)
    worldVertex(b, i + 1)
    worldVertex(c, i + 2)
    const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length()
    center
      .addScaledVector(a, area)
      .addScaledVector(b, area)
      .addScaledVector(c, area)
    doubledArea += area
  }
  if (!Number.isFinite(doubledArea) || doubledArea <= 0) return
  return center.divideScalar(3 * doubledArea)
}
