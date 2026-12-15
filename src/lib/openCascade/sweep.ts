import { similarity } from '@src/lib/openCascade/similarity'
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { ModelingCmd } from '@kittycad/lib'
import type { OpenCascadeInstance, TopoDS_Edge } from 'replicad-opencascadejs'
import type { OwnHandle, SketchPlane } from '@src/lib/openCascade/geometry'

// Keep the same binormal for section placement and sketches on sweep caps.
export function sweepBinormal(path: SketchPlane) {
  return new Vector3().crossVectors(path.y_axis, path.x_axis).normalize()
}

/** Place a planar section in the initial frame of its trajectory. MakePipe
 * transports that placement along the remaining edges. */
export function sweepPlacement(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  cmd: Extract<ModelingCmd, { type: 'sweep' }>,
  profile: SketchPlane,
  path: SketchPlane | undefined,
  edge: TopoDS_Edge
) {
  const curve = own(new oc.BRepAdaptor_Curve(edge))
  const reversed = edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED
  const t = reversed ? curve.LastParameter() : curve.FirstParameter()
  const p = own(curve.Value(t)),
    v = own(curve.DN(t, 1))
  const start = new Vector3(p.X(), p.Y(), p.Z())
  const tangent = new Vector3(v.X(), v.Y(), v.Z()).normalize()
  if (reversed) tangent.negate()
  if (!tangent.lengthSq()) return new Error('Missing sweep tangent')
  const normal = new Vector3()
    .crossVectors(profile.x_axis, profile.y_axis)
    .normalize()
  const matrix = new Matrix4()
  if (path && cmd.relative_to) {
    // Legacy planar sweeps align the section's Y axis to the negative
    // trajectory normal about the projected start of the path.
    const binormal = sweepBinormal(path)
    const x = new Vector3().crossVectors(binormal, tangent).normalize()
    const angle = binormal.angleTo(new Vector3().copy(profile.y_axis))
    const anchor = start
      .clone()
      .sub(profile.origin)
      .projectOnPlane(normal)
      .add(profile.origin)
    const frame = new Matrix4()
      .makeBasis(
        new Vector3().copy(profile.x_axis),
        new Vector3().copy(profile.y_axis),
        normal
      )
      .setPosition(anchor)
    matrix
      .makeBasis(x, binormal, tangent)
      .setPosition(start)
      .multiply(new Matrix4().makeRotationZ(angle))
      .multiply(frame.invert())
  } else {
    if (cmd.orient_profile_perpendicular) {
      if (cmd.projected_axis && !('axis' in cmd.projected_axis))
        return new Error('Expected an explicit sweep alignment axis')
      const up = new Vector3()
        .copy(cmd.projected_axis?.axis.direction ?? { x: 0, y: 0, z: 1 })
        .projectOnPlane(tangent)
      if (up.lengthSq() < 1e-12)
        matrix.makeRotationFromQuaternion(
          new Quaternion().setFromUnitVectors(normal, tangent)
        )
      else {
        up.normalize()
        const from = new Matrix4().makeBasis(
          new Vector3().copy(profile.x_axis),
          new Vector3().copy(profile.y_axis),
          normal
        )
        matrix
          .makeBasis(new Vector3().crossVectors(up, tangent), up, tangent)
          .multiply(from.invert())
      }
    }
    if (cmd.translate_profile_to_path) matrix.setPosition(start)
  }
  return similarity(oc, own, matrix) ?? new Error('Invalid sweep frame')
}
