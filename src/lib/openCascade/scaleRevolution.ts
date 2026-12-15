import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import { type Matrix4, Vector3 } from 'three'
import type { Body, OwnHandle } from '@src/lib/openCascade/geometry'

export function mappedRim(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  shape: TopoDS_Shape,
  matrix: Matrix4
) {
  const curve = own(new oc.BRepAdaptor_Curve(own(oc.TopoDS.Edge(shape))))
  if (
    curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Circle &&
    curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Ellipse
  )
    return
  const point = (t: number) => {
    const p = own(curve.Value(t))
    return new Vector3(p.X(), p.Y(), p.Z()).applyMatrix4(matrix)
  }
  const center = point(0).add(point(Math.PI)).multiplyScalar(0.5)
  return {
    center,
    circular: curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle,
    u: point(0).sub(center),
    v: point(Math.PI / 2).sub(center),
  }
}

// In a meridian section each circular rim becomes one vertex. Planes,
// cylinders and cones connect those vertices with straight segments.
// Revolving the section restores the face and rim IDs via OCCT history.
export function scaleRevolution(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  const {
    native,
    topology: { brep },
    groups,
  } = body.mesh
  if (body.surface || !brep.edges.length || !brep.edges.every((e) => e.closed))
    return
  const rims = []
  for (const edge of brep.edges) {
    const source = native.edges.get(edge.extras.KITTYCAD.uuid)!
    const rim = mappedRim(oc, own, source, matrix)
    if (!rim?.circular) return
    const { center, u, v } = rim
    const radius = u.length()
    if (
      Math.abs(radius - v.length()) > 1e-10 * radius ||
      Math.abs(u.dot(v)) > 1e-10 * radius * radius
    )
      return
    const normal = new Vector3().crossVectors(u, v).normalize()
    rims.push({ source, center, radius, normal, direction: u.normalize() })
  }
  const { center, normal, direction } = rims[0]
  const tolerance = oc.Precision.Confusion()
  const points = []
  for (const rim of rims) {
    if (
      rim.normal.clone().cross(normal).length() > 1e-10 ||
      rim.center.clone().sub(center).cross(normal).length() > tolerance
    )
      return
    points.push(rim.center.clone().addScaledVector(direction, rim.radius))
  }
  const caps: number[] = []
  const segments: { a: number; b: number; face?: TopoDS_Shape }[] = []
  for (const group of groups) {
    const face = native.faces.get(group.info.face_id)!
    const type = own(
      new oc.BRepAdaptor_Surface(own(oc.TopoDS.Face(face)))
    ).GetType()
    const { GeomAbs_Plane, GeomAbs_Cylinder, GeomAbs_Cone } =
      oc.GeomAbs_SurfaceType
    if (
      type !== GeomAbs_Plane &&
      type !== GeomAbs_Cylinder &&
      type !== GeomAbs_Cone
    )
      return
    const uses = group.loops.flatMap(([i]) => brep.loops[i].edges)
    if (uses.length === 1 && type === GeomAbs_Plane) {
      const a = uses[0][0]
      const b = points.length
      points.push(rims[a].center)
      caps.push(b)
      segments.push({ a, b, face })
    } else if (uses.length === 2) {
      segments.push({ a: uses[0][0], b: uses[1][0], face })
    } else return
  }
  if (caps.length === 2) segments.push({ a: caps[0], b: caps[1] })
  else if (caps.length) return
  const point = (p: Vector3) => own(new oc.gp_Pnt(p.x, p.y, p.z))
  const vertices = points.map((p) =>
    own(own(new oc.BRepBuilderAPI_MakeVertex(point(p))).Vertex())
  )
  const wire = own(new oc.BRepBuilderAPI_MakeWire())
  const section = new Map<TopoDS_Shape, TopoDS_Shape>()
  rims.forEach((rim, i) => section.set(rim.source, vertices[i]))
  let current = 0
  while (segments.length) {
    const index = segments.findIndex((s) => s.a === current || s.b === current)
    if (index < 0) return
    const [{ a, b, face }] = segments.splice(index, 1)
    const next = a === current ? b : a
    const make = own(
      new oc.BRepBuilderAPI_MakeEdge(vertices[current], vertices[next])
    )
    if (!make.IsDone()) return new Error('Scale collapsed a radial segment')
    const edge = own(make.Edge())
    wire.Add(edge)
    if (!wire.IsDone()) return new Error('Disconnected radial section')
    if (face) section.set(face, edge)
    current = next
  }
  if (current !== 0) return
  const profile = own(new oc.BRepBuilderAPI_MakeFace(own(wire.Wire()), true))
  if (!profile.IsDone()) return new Error('Invalid radial section')
  const axis = own(
    new oc.gp_Ax1(
      point(center),
      own(new oc.gp_Dir(normal.x, normal.y, normal.z))
    )
  )
  const builder = own(
    new oc.BRepPrimAPI_MakeRevol(own(profile.Face()), axis, 2 * Math.PI, true)
  )
  if (!builder.IsDone()) return new Error('Could not revolve scaled section')
  const shape = own(builder.Shape())
  if (!own(new oc.BRepCheck_Analyzer(shape)).IsValid())
    return new Error('Invalid scaled revolution')
  const history = new Map<TopoDS_Shape, TopoDS_Shape>()
  for (const [source, part] of section) {
    const generated = own(builder.Generated(part))
    if (generated.IsEmpty())
      return new Error('Missing scaled revolution history')
    history.set(source, own(generated.First()))
  }
  return { shape, moved: (s: TopoDS_Shape) => history.get(s)! }
}
