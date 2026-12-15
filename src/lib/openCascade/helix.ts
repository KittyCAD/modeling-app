import { facePlane, planeData } from '@src/lib/openCascade/facePlane'
import type { ModelingCmd } from '@kittycad/lib'
import { boundsCenter } from '@src/lib/openCascade/bodyTransforms'
import type { Body, OwnHandle } from '@src/lib/openCascade/geometry'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { Quaternion, Vector3 } from 'three'

export type Helix = Extract<
  ModelingCmd,
  { type: 'entity_make_helix_from_params' }
>

export function onCylinder(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  bodies: Map<string, Body>,
  cmd: Extract<ModelingCmd, { type: 'entity_make_helix' }>
): Helix | Error {
  const body = bodies.get(cmd.cylinder_id)
  if (!body) return new Error('Unknown cylinder for the helix')
  // Zoo uses the widest cylindrical wall, including on a revolved shaft.
  let radius = 0,
    height = 0
  const axis = new Vector3()
  for (const group of body.mesh.groups) {
    if (group.surface?.type !== 'cylinder') continue
    const shape = body.mesh.native.faces.get(group.info.face_id)!
    const adaptor = own(new oc.BRepAdaptor_Surface(own(oc.TopoDS.Face(shape))))
    const cylinder = own(adaptor.Cylinder())
    if (cylinder.Radius() <= radius) continue
    radius = cylinder.Radius()
    const dir = own(own(cylinder.Axis()).Direction())
    axis.set(dir.X(), dir.Y(), dir.Z())
    height = adaptor.LastVParameter() - adaptor.FirstVParameter()
  }
  if (!radius) return new Error('Expected a cylinder for the helix')
  // The cylinder's V direction can oppose the extrusion. Its END cap
  // gives the direction from the original section to the opposite rim.
  const top = body.mesh.groups.find((g) => g.info.cap === 'top')
  if (top && body.adjacency.length) {
    const cap = facePlane(oc, bodies, top.info.face_id)
    if (cap && !(cap instanceof Error) && planeData(cap).z_axis.dot(axis) < 0)
      axis.negate()
  }
  const center = boundsCenter(oc, body.mesh.native.shape).addScaledVector(
    axis,
    -height / 2
  )
  return {
    ...cmd,
    type: 'entity_make_helix_from_params',
    center,
    axis,
    radius,
    length: cmd.length ?? height,
  }
}

// A straight line in the cylinder's (angle, height) coordinates traces a helix.
// Build the corresponding 3D curve for OCCT's pipe builder.
export function helixWire(oc: OpenCascadeInstance, own: OwnHandle, h: Helix) {
  const axis = new Vector3().copy(h.axis).normalize()
  const x = new Vector3(1, 0, 0)
  if (axis.z !== -1)
    x.applyQuaternion(
      new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), axis)
    )
  const frame = own(
    new oc.gp_Ax3(
      own(new oc.gp_Pnt(h.center.x, h.center.y, h.center.z)),
      own(new oc.gp_Dir(axis.x, axis.y, axis.z)),
      own(new oc.gp_Dir(x.x, x.y, x.z))
    )
  )
  const cylinder = own(new oc.Geom_CylindricalSurface(frame, h.radius))
  const angle = h.start_angle
  const start = angle
    ? angle.value * (angle.unit === 'degrees' ? Math.PI / 180 : 1)
    : 0
  const turn = 2 * Math.PI * h.revolutions * (h.is_clockwise ? -1 : 1)
  const line = own(
    new oc.Geom2d_Line(
      own(new oc.gp_Pnt2d(start, 0)),
      own(new oc.gp_Dir2d(turn, h.length))
    )
  )
  const maker = own(
    new oc.BRepBuilderAPI_MakeEdge(
      line,
      cylinder,
      0,
      Math.hypot(turn, h.length)
    )
  )
  if (!maker.IsDone()) return new Error('Could not build helix on cylinder')
  const edge = own(maker.Edge())
  if (
    !oc.BRepLib.BuildCurve3d(
      edge,
      1e-7,
      oc.GeomAbs_Shape.GeomAbs_C2,
      14,
      Math.max(30, Math.ceil(Math.abs(h.revolutions) * 12))
    )
  )
    return new Error('Could not build 3D helix')
  return { edge, wire: own(own(new oc.BRepBuilderAPI_MakeWire(edge)).Wire()) }
}
