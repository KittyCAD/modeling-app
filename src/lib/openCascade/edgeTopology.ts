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
    } else {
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
    for (; found.More(); found.Next()) {
      const edge = own(oc.TopoDS.Edge(own(found.Current())))
      // A seam appears twice on the periodic wall; only the two rims bound distinct faces.
      if (oc.BRep_Tool.Degenerated(edge) || oc.BRep_Tool.IsClosed(edge, face))
        continue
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
