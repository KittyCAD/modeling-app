import type { OpenCascadeInstance, TopoDS_Edge } from 'replicad-opencascadejs'
import type { OwnHandle } from '@src/lib/openCascade/geometry'

// Zoo's bezApproximateRational option replaces each arc with a polynomial
// cubic spline. Keep the spans in one OCCT edge to preserve the segment ID.
export function polynomialSection(
  oc: OpenCascadeInstance,
  own: OwnHandle,
  edges: TopoDS_Edge[]
) {
  const builder = own(new oc.BRepBuilderAPI_MakeWire())
  const converted: TopoDS_Edge[] = []
  for (const edge of edges) {
    const curve = own(new oc.BRepAdaptor_Curve(edge))
    let sectionEdge = edge
    if (curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle) {
      const first = curve.FirstParameter(),
        last = curve.LastParameter()
      const radius = own(curve.Circle()).Radius()
      // The radial error of the tangent-matched quarter circle is below
      // 0.000273 times the radius and decreases by 64x per bisection.
      let count = Math.ceil((last - first) / (Math.PI / 2))
      while (
        0.000273 * radius * ((last - first) / ((count * Math.PI) / 2)) ** 6 >
        1e-4
      )
        count *= 2
      const step = (last - first) / count
      const tangent = (4 / 3) * Math.tan(step / 4)
      const poles = own(new oc.NCollection_Array1_gp_Pnt(1, 3 * count + 1))
      const knots = own(new oc.NCollection_Array1_double(1, count + 1))
      const mult = own(new oc.NCollection_Array1_int(1, count + 1))
      for (let i = 0; i <= count; i++) {
        const u = first + step * i
        const p = own(curve.Value(u))
        const d = own(curve.DN(u, 1))
        const offset = (k: number) =>
          own(
            new oc.gp_Pnt(
              p.X() + k * d.X(),
              p.Y() + k * d.Y(),
              p.Z() + k * d.Z()
            )
          )
        poles.SetValue(3 * i + 1, p)
        if (i) poles.SetValue(3 * i, offset(-tangent))
        if (i < count) poles.SetValue(3 * i + 2, offset(tangent))
        knots.SetValue(i + 1, i)
        mult.SetValue(i + 1, i === 0 || i === count ? 4 : 3)
      }
      const spline = own(new oc.Geom_BSplineCurve(poles, knots, mult, 3, false))
      const maker = own(new oc.BRepBuilderAPI_MakeEdge(spline))
      if (!maker.IsDone()) return new Error('Invalid polynomial loft edge')
      sectionEdge = own(maker.Edge())
      if (edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED)
        sectionEdge.Reverse()
    }
    builder.Add(sectionEdge)
    if (!builder.IsDone())
      return new Error('Disconnected polynomial loft section')
    converted.push(own(builder.Edge()))
  }
  return { boundary: own(builder.Wire()), edges: converted }
}
