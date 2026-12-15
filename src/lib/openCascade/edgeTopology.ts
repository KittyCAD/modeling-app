import type { EntityReference } from '@kittycad/lib'
import type {
  OpenCascadeInstance,
  TopoDS_Edge,
  TopoDS_Vertex,
  TopoDS_Face,
  TopoDS_Shape,
} from 'replicad-opencascadejs'
import type {
  KITTYCAD_GLTF_EDGE,
  KITTYCAD_GLTF_CURVE3D,
  KIITYCAD_GLTF_VERTEX,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'

type Own = <T extends { delete(): void }>(handle: T) => T
type Oriented = [number, number]
type EdgeReference = Extract<EntityReference, { type: 'edge' }>

function vector(
  p: { X(): number; Y(): number; Z(): number },
  scale: number
): KIITYCAD_GLTF_VERTEX {
  return [p.X() * scale, p.Z() * scale, -p.Y() * scale]
}

export function emptyBoundaryRepresentation() {
  const edges: KITTYCAD_GLTF_EDGE[] = []
  const curves3D: KITTYCAD_GLTF_CURVE3D[] = []
  const vertices: KIITYCAD_GLTF_VERTEX[] = []
  const loops: { edges: Oriented[] }[] = []
  return { edges, vertices, curves3D, loops }
}

/** Gather each shared edge once. All OCCT handles belong to the tessellation call. */
export function createEdgeTopology(
  oc: OpenCascadeInstance,
  own: Own,
  baseEdges: { shape: TopoDS_Shape; id: string }[],
  brep = emptyBoundaryRepresentation()
) {
  const shapes: TopoDS_Edge[] = []
  const points: TopoDS_Vertex[] = []
  const { edges, vertices, curves3D, loops } = brep
  const firstVertex = vertices.length
  const firstEdge = edges.length
  const sides: string[][] = []
  const forward = oc.TopAbs_Orientation.TopAbs_FORWARD

  function vertexIndex(vertex: TopoDS_Vertex) {
    const existing = points.findIndex((p) => p.IsSame(vertex))
    if (existing >= 0) return firstVertex + existing
    points.push(vertex)
    vertices.push(vector(own(oc.BRep_Tool.Pnt(vertex)), 0.001))
    return vertices.length - 1
  }

  function edgeIndex(shape: TopoDS_Edge, segmentId?: string) {
    const existing = shapes.findIndex((edge) => edge.IsSame(shape))
    if (existing >= 0) return firstEdge + existing
    const edge = own(oc.TopoDS.Edge(own(shape.Oriented(forward))))
    const curve = own(new oc.BRepAdaptor_Curve(edge))
    const index = edges.length
    const id =
      segmentId ??
      baseEdges.find((base) => base.shape.IsSame(edge))?.id ??
      crypto.randomUUID()
    const extras = { KITTYCAD: { uuid: id } }
    const t: [number, number] = [curve.FirstParameter(), curve.LastParameter()]
    const geometry: [number, number] = [curves3D.length, 1]
    const circleEdge = curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Circle
    const spline =
      curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_BSplineCurve
        ? own(curve.BSpline())
        : undefined
    const closed = circleEdge && Math.abs(t[1] - t[0] - 2 * Math.PI) < 1e-8
    let start = -1,
      end = -1
    if (!closed) {
      const endpoints = own(
        new oc.TopExp_Explorer(edge, oc.TopAbs_ShapeEnum.TopAbs_VERTEX)
      )
      for (; endpoints.More(); endpoints.Next()) {
        const v = own(oc.TopoDS.Vertex(own(endpoints.Current())))
        if (v.Orientation() === forward) start = vertexIndex(v)
        else end = vertexIndex(v)
      }
    }
    if (circleEdge) {
      const circle = own(curve.Circle())
      const frame = own(circle.Position())
      curves3D.push({
        type: 'circle',
        circle: {
          origin: vector(own(frame.Location()), 0.001),
          xAxis: vector(own(frame.XDirection()), 1),
          yAxis: vector(own(frame.YDirection()), 1),
          radius: circle.Radius() * 0.001,
        },
      })
      edges.push({
        curve: geometry,
        t,
        ...(closed ? { closed: true } : { start, end }),
        extras,
      })
    } else if (curve.GetType() === oc.GeomAbs_CurveType.GeomAbs_Line) {
      curves3D.push({
        type: 'line',
        line: {
          origin: vector(own(curve.Value(0)), 0.001),
          direction: vector(own(curve.DN(0, 1)), 1),
        },
      })
      edges.push({
        curve: geometry,
        t: [t[0] * 0.001, t[1] * 0.001],
        start,
        end,
        extras,
      })
    } else if (
      spline &&
      !spline.IsPeriodic() &&
      t[0] >= spline.FirstParameter() &&
      t[1] <= spline.LastParameter()
    ) {
      // Preserve every knot span. Uniform probes can miss a whole number
      // of turns on a helix and collapse its edge pick to the centerline.
      const controlPoints = Array.from({ length: spline.NbPoles() }, (_, i) =>
        vector(own(spline.Pole(i + 1)), 0.001)
      )
      const weights = spline.IsRational()
        ? controlPoints.map((_, i) => spline.Weight(i + 1))
        : undefined
      const knotVector: number[] = []
      for (let i = 1; i <= spline.NbKnots(); i++) {
        const knot = spline.Knot(i)
        const n = spline.Multiplicity(i)
        for (let j = 0; j < n; j++) knotVector.push(knot)
      }
      curves3D.push({
        type: 'nurbs',
        nurbs: {
          controlPoints,
          weights,
          knotVector,
          order: spline.Degree() + 1,
        },
      })
      edges.push({
        curve: geometry,
        t,
        ...(start === end ? { closed: true } : { start, end }),
        extras,
      })
    } else {
      // Cylinder intersections can return to the same vertex. A straight
      // chord would collapse the entire pick to one point. Encode the OCCT
      // samples as a clamped linear spline, one span per polyline segment.
      const point = (u: number) => {
        const p = curve.Value(u)
        try {
          return vector(p, 0.001)
        } finally {
          p.delete()
        }
      }
      const controlPoints = [point(t[0])]
      function span(
        a: number,
        b: number,
        endPoint: KIITYCAD_GLTF_VERTEX,
        depth: number
      ) {
        const from = controlPoints[controlPoints.length - 1]
        const mid = (a + b) / 2
        const p = point(mid)
        // Match the renderer's 0.002 mm chord tolerance, with bounded subdivision.
        const error = Math.hypot(
          ...p.map((v, i) => v - (from[i] + endPoint[i]) / 2)
        )
        if (depth && error > 0.000002) {
          span(a, mid, p, depth - 1)
          span(mid, b, endPoint, depth - 1)
        } else controlPoints.push(endPoint)
      }
      let a = t[0]
      for (let i = 1; i <= 8; i++) {
        const b = i === 8 ? t[1] : t[0] + ((t[1] - t[0]) * i) / 8
        span(a, b, point(b), 7)
        a = b
      }
      const count = controlPoints.length
      const knots = controlPoints.map((_, i) => i)
      const last = count - 1
      curves3D.push({
        type: 'nurbs',
        nurbs: { order: 2, controlPoints, knotVector: [0, ...knots, last] },
      })
      edges.push({
        curve: geometry,
        t: [0, last],
        ...(start === end ? { closed: true } : { start, end }),
        extras,
      })
    }
    shapes.push(edge)
    sides.push([])
    return index
  }
  function endpoint([i, sign]: Oriented, atStart: boolean) {
    return (sign === 1) === atStart ? edges[i].start : edges[i].end
  }
  function faceLoops(face: TopoDS_Face, id: string): Oriented[] | Error {
    const uses: Oriented[] = []
    const found = own(
      new oc.TopExp_Explorer(face, oc.TopAbs_ShapeEnum.TopAbs_EDGE)
    )
    const seams: TopoDS_Edge[] = []
    const boundary: TopoDS_Edge[] = []
    for (; found.More(); found.Next()) {
      const edge = own(oc.TopoDS.Edge(own(found.Current())))
      // Internal and external edges can mark contact inside a face without bounding it.
      if (
        edge.Orientation() !== forward &&
        edge.Orientation() !== oc.TopAbs_Orientation.TopAbs_REVERSED
      )
        continue
      if (oc.BRep_Tool.Degenerated(edge)) continue
      // A cut can leave one side of a periodic seam on each of two faces.
      // IsClosed detects both p-curves on the underlying surface even then.
      // Only cancel opposite uses of the same edge within this face.
      if (oc.BRep_Tool.IsClosed(edge, face)) {
        const other = seams.findIndex(
          (candidate) =>
            candidate.IsSame(edge) &&
            candidate.Orientation() !== edge.Orientation()
        )
        if (other < 0) seams.push(edge)
        else seams.splice(other, 1)
      } else boundary.push(edge)
    }
    for (const edge of boundary.concat(seams)) {
      const i = edgeIndex(edge)
      sides[i - firstEdge].push(id)
      uses.push([i, edge.Orientation() === forward ? 1 : -1])
    }
    return appendLoops(uses)
  }
  function appendLoops(uses: Oriented[]) {
    const result: Oriented[] = []
    while (uses.length) {
      const first = uses.pop()!
      const chain = [first]
      if (!edges[first[0]].closed) {
        let end = endpoint(first, false)
        while (end !== endpoint(first, true)) {
          const i = uses.findIndex((use) => endpoint(use, true) === end)
          if (i < 0) return new Error('Disconnected OpenCascade face boundary')
          const [next] = uses.splice(i, 1)
          chain.push(next)
          end = endpoint(next, false)
        }
      }
      result.push([loops.length, 1])
      loops.push({ edges: chain })
    }
    return result
  }
  function finish() {
    const references = new Map<string, EdgeReference>()
    const ids = new Map<string, string>()
    // Several open sheet boundaries may belong to the same face.
    const occurrences = new Map<string, number>()
    edges.slice(firstEdge).forEach((edge, i) => {
      const uuid = edge.extras.KITTYCAD.uuid
      const reference: EdgeReference = {
        type: 'edge',
        side_faces: sides[i],
        end_faces: [],
      }
      const key = entityReferenceKey(reference)!
      const count = occurrences.get(key) ?? 0
      if (count) reference.index = count
      occurrences.set(key, count + 1)
      references.set(uuid, reference)
      ids.set(entityReferenceKey(reference)!, uuid)
    })
    return { brep: { edges, vertices, curves3D, loops }, references, ids }
  }
  return { edgeIndex, faceLoops, appendLoops, finish, shapes }
}
