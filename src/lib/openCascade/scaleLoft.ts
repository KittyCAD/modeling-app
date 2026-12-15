import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import { type Matrix4, Vector3 } from 'three'
import type { Body, OwnHandle } from '@src/lib/openCascade/geometry'
import { mapPoles } from '@src/lib/openCascade/scaleClosedSurface'

// A closed, untrimmed loft has two planar ends. Build each end from the
// wall's actual boundary edge so that all three faces share topology.
export function scaleLoft(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  const {
    native,
    groups,
    topology: { brep },
  } = body.mesh
  if (
    body.surface ||
    groups.length !== 3 ||
    brep.edges.length !== 2 ||
    !brep.edges.every((e) => e.closed)
  )
    return
  const wall = groups.find((g) => g.info.cap === 'none')
  if (!wall) return
  const old = native.faces.get(wall.info.face_id)!
  const surface = own(new oc.BRepAdaptor_Surface(own(oc.TopoDS.Face(old))))
  if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface)
    return
  const spline = own(surface.BSpline())
  if (!spline.IsUClosed() || spline.IsVClosed()) return
  const tol = oc.Precision.Confusion()
  const first = surface.FirstVParameter(),
    last = surface.LastVParameter()
  if (
    Math.abs(first - spline.VKnot(spline.FirstVKnotIndex())) > 1e-10 ||
    Math.abs(last - spline.VKnot(spline.LastVKnotIndex())) > 1e-10
  )
    return
  mapPoles(oc, own, spline, matrix)
  const make = own(new oc.BRepBuilderAPI_MakeFace(spline, tol))
  if (!make.IsDone()) return new Error('Could not scale the loft wall')
  const next = own(make.Face())
  const shell = own(new oc.TopoDS_Shell())
  const builder = own(new oc.TopoDS_Builder())
  builder.MakeShell(shell)
  builder.Add(shell, next)
  const history = new Map<TopoDS_Shape, TopoDS_Shape>([[old, next]])
  const caps = groups.filter((g) => g !== wall)
  const inverse = matrix.clone().invert()
  const boundaries = own(
    new oc.TopExp_Explorer(next, oc.TopAbs_ShapeEnum.TopAbs_EDGE)
  )
  for (; boundaries.More(); boundaries.Next()) {
    const edge = own(oc.TopoDS.Edge(own(boundaries.Current())))
    if (oc.BRep_Tool.IsClosed(edge, next)) continue
    const curve = own(new oc.BRepAdaptor_Curve(edge))
    const p = own(curve.Value(curve.FirstParameter()))
    const v = new Vector3(p.X(), p.Y(), p.Z()).applyMatrix4(inverse)
    const originalPoint = own(new oc.gp_Pnt(v.x, v.y, v.z))
    const cap = caps.find((g) => {
      const f = own(
        new oc.BRepAdaptor_Surface(
          own(oc.TopoDS.Face(native.faces.get(g.info.face_id)!))
        )
      )
      if (f.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return false
      const original = own(f.Plane())
      return original.Distance(originalPoint) < tol
    })
    if (!cap || cap.loops.length !== 1) return
    const [index] = brep.loops[cap.loops[0][0]].edges[0]
    const wire = own(
      own(
        new oc.BRepBuilderAPI_MakeWire(
          own(oc.TopoDS.Edge(own(edge.Reversed())))
        )
      ).Wire()
    )
    const end = own(new oc.BRepBuilderAPI_MakeFace(wire, true))
    if (!end.IsDone()) return new Error('Could not close the scaled loft')
    const face = own(end.Face())
    builder.Add(shell, face)
    history.set(native.faces.get(cap.info.face_id)!, face)
    history.set(native.edges.get(brep.edges[index].extras.KITTYCAD.uuid)!, edge)
  }
  if (history.size !== native.faces.size + native.edges.size)
    return new Error('Missing scaled loft boundaries')
  const shape = own(own(new oc.BRepBuilderAPI_MakeSolid(shell)).Solid())
  if (
    !oc.BRepLib.OrientClosedSolid(shape) ||
    !own(new oc.BRepCheck_Analyzer(shape)).IsValid()
  )
    return new Error('Invalid scaled loft')
  return { shape, moved: (s: TopoDS_Shape) => history.get(s)! }
}
