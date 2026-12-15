import type {
  OpenCascadeInstance,
  Geom_BSplineSurface,
} from 'replicad-opencascadejs'
import { type Matrix4, Vector3 } from 'three'
import type { Body, OwnHandle } from '@src/lib/openCascade/geometry'

// A complete sphere has no trimming edges. Its rational B-spline weights
// stay fixed under an affine map, so moving the poles gives an exact
// ellipsoid with the same single pickable face.
export function scaleClosedSurface(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  body: Body,
  matrix: Matrix4
) {
  const { native } = body.mesh
  const original = native.faces.values().next().value
  if (body.surface || native.faces.size !== 1 || native.edges.size || !original)
    return
  const surface = own(new oc.BRepAdaptor_Surface(own(oc.TopoDS.Face(original))))
  const type = surface.GetType()
  // The adaptor returns a transformed copy for an already scaled sphere.
  const spline =
    type === oc.GeomAbs_SurfaceType.GeomAbs_Sphere
      ? own(
          oc.GeomConvert.SurfaceToBSplineSurface(
            own(new oc.Geom_SphericalSurface(own(surface.Sphere())))
          )
        )
      : type === oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface
        ? own(surface.BSpline())
        : undefined
  if (!spline) return
  mapPoles(oc, own, spline, matrix)
  const make = own(
    new oc.BRepBuilderAPI_MakeFace(spline, oc.Precision.Confusion())
  )
  if (!make.IsDone()) return new Error('Could not build the scaled surface')
  const next = own(make.Face())
  const shell = own(new oc.TopoDS_Shell())
  const builder = own(new oc.TopoDS_Builder())
  builder.MakeShell(shell)
  builder.Add(shell, next)
  const shape = own(own(new oc.BRepBuilderAPI_MakeSolid(shell)).Solid())
  if (
    !oc.BRepLib.OrientClosedSolid(shape) ||
    !own(new oc.BRepCheck_Analyzer(shape)).IsValid()
  )
    return new Error('Invalid scaled solid')
  return { shape, moved: () => next }
}

export function mapPoles(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  spline: Geom_BSplineSurface,
  matrix: Matrix4
) {
  for (let i = 1; i <= spline.NbUPoles(); i++) {
    for (let j = 1; j <= spline.NbVPoles(); j++) {
      const p = own(spline.Pole(i, j))
      const v = new Vector3(p.X(), p.Y(), p.Z()).applyMatrix4(matrix)
      spline.SetPole(i, j, own(new oc.gp_Pnt(v.x, v.y, v.z)))
    }
  }
}
