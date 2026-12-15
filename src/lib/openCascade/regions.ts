import { Vector3 } from 'three'
import type { ModelingCmd, Point2d } from '@kittycad/lib'
import type {
  OpenCascadeInstance,
  TopoDS_Edge,
  TopoDS_Face,
  TopoDS_Shape,
  TopoDS_Wire,
} from 'replicad-opencascadejs'
import {
  buildProfileWire,
  sketchNormal,
  withHandles,
  type OwnHandle,
  type Profile,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

// Toolpaths merges solved sketch vertices within this distance in millimeters.
export const sketchCoincidence = 0.0001

export type SketchContour = {
  holeIndex?: number
  segments: string[]
  profile: Profile
}
type BoundaryEdge = { edge: TopoDS_Edge; segment: string }
export type RegionLoop = { wire: TopoDS_Wire; edges: BoundaryEdge[] }
/** A bounded cell of the sketch arrangement, with source IDs for every split edge. */
export type Region = {
  face: TopoDS_Face
  loops: RegionLoop[]
  id: string
  junctions?: { stroke: string; boundary: string }[]
}
type Selection = Extract<
  ModelingCmd,
  { type: 'create_region' | 'create_region_from_query_point' }
>

export function partitionSketch(
  oc: OpenCascadeInstance,
  retain: OwnHandle,
  plane: SketchPlane,
  contours: SketchContour[]
) {
  return withHandles((own) => {
    const cells: Region[] = []
    if (!contours.length) return cells
    const tools = own(new oc.NCollection_List_TopoDS_Shape())
    const subtract = contours[1]?.holeIndex !== undefined
    const args = own(new oc.NCollection_List_TopoDS_Shape())
    const bounds = own(new oc.Bnd_Box())
    const sources: BoundaryEdge[] = []
    for (const contour of contours) {
      const wire = buildProfileWire(oc, own, contour.profile, plane)
      if (wire instanceof Error) return wire
      if (subtract) {
        if (!wire.boundary.Closed())
          return new Error('subtract2d requires closed contours')
        const face = own(new oc.BRepBuilderAPI_MakeFace(wire.boundary, true))
        if (!face.IsDone()) return new Error('Invalid subtract2d face')
        const list = contour.holeIndex === undefined ? args : tools
        own(list.Append(own(face.Face())))
      }
      wire.edges.forEach((edge, i) => {
        if (!subtract) {
          own(tools.Append(edge))
          oc.BRepBndLib.Add(edge, bounds, false)
        }
        sources.push({ edge, segment: contour.segments[i] })
      })
    }
    // The temporary rectangle encloses all the cutters. Only its exterior cell
    // has boundary edges without a source segment.
    const o = plane.origin
    const origin = own(new oc.gp_Pnt(o.x, o.y, o.z))
    const normal = sketchNormal(oc, own, plane)
    const surface = own(new oc.gp_Pln(origin, normal))
    if (!subtract) {
      const size =
        1 +
        own(bounds.CornerMin()).Distance(origin) +
        own(bounds.CornerMax()).Distance(origin)
      const sheet = own(
        new oc.BRepBuilderAPI_MakeFace(surface, -size, size, -size, size)
      )
      own(args.Append(own(sheet.Face())))
    }
    // A planar cut keeps all surviving islands and the history of trimmed
    // edges, even when the cutter crosses the outline or another cutter.
    const splitter = own(
      subtract ? new oc.BRepAlgoAPI_Cut() : new oc.BRepAlgoAPI_Splitter()
    )
    splitter.SetArguments(args)
    splitter.SetTools(tools)
    splitter.SetNonDestructive(true)
    splitter.SetFuzzyValue(sketchCoincidence)
    splitter.Build()
    if (!splitter.IsDone())
      return new Error('OpenCascade could not partition the sketch')
    const fragments: { shape: TopoDS_Shape; segment: string }[] = []
    for (const { edge, segment } of sources) {
      const modified = own(splitter.Modified(edge))
      const parts = own(new oc.NCollection_List_TopoDS_Shape())
      own(parts.Assign(modified))
      if (parts.IsEmpty()) fragments.push({ shape: edge, segment })
      while (!parts.IsEmpty()) {
        fragments.push({ shape: own(parts.First()), segment })
        parts.RemoveFirst()
      }
    }
    const faces = own(
      new oc.TopExp_Explorer(
        own(splitter.Shape()),
        oc.TopAbs_ShapeEnum.TopAbs_FACE
      )
    )
    for (; faces.More(); faces.Next()) {
      const face = own(oc.TopoDS.Face(own(faces.Current())))
      const outer = own(oc.BRepTools.OuterWire(face))
      const loops: RegionLoop[] = []
      const wires = own(
        new oc.TopExp_Explorer(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE)
      )
      const strokes: BoundaryEdge[] = []
      let exterior = false
      for (; wires.More(); wires.Next()) {
        const wire = own(oc.TopoDS.Wire(own(wires.Current())))
        const edges: BoundaryEdge[] = []
        const found = own(
          new oc.TopExp_Explorer(wire, oc.TopAbs_ShapeEnum.TopAbs_EDGE)
        )
        for (; found.More(); found.Next()) {
          const edge = own(oc.TopoDS.Edge(own(found.Current())))
          const source = fragments.find((f) => f.shape.IsSame(edge))
          if (!source) {
            if (subtract)
              return new Error('Missing subtract2d boundary history')
            exterior = true
            break
          }
          edges.push({ edge, segment: source.segment })
        }
        if (exterior) break
        if (wire.IsSame(outer)) loops.unshift({ wire, edges })
        else if (
          !wire.Closed() ||
          wire.Orientation() === oc.TopAbs_Orientation.TopAbs_INTERNAL ||
          edges.every(
            ({ edge }) =>
              edge.Orientation() === oc.TopAbs_Orientation.TopAbs_INTERNAL
          )
        )
          strokes.push(...edges)
        else loops.push({ wire, edges })
      }
      if (exterior || !loops.length) continue
      if (subtract) {
        // Cut faces can use the cutter's surface. Keep its p-curves with that surface.
        cells.push({
          id: crypto.randomUUID(),
          face: retain(oc.TopoDS.Face(face)),
          loops: retainLoops(loops),
        })
        continue
      }
      // Internal strokes don't bound material. Rebuild the face using just its loops.
      const maker = own(
        new oc.BRepBuilderAPI_MakeFace(surface, loops[0].wire, true)
      )
      for (const hole of loops.slice(1)) maker.Add(hole.wire)
      if (!maker.IsDone()) return new Error('Invalid sketch region')
      cells.push({
        id: crypto.randomUUID(),
        face: retain(maker.Face()),
        junctions: strokeJunctions(strokes, loops[0].edges),
        loops: retainLoops(loops),
      })
    }
    // A dangling stroke can identify a region at a shared vertex. Only
    // remember the segment pair so the stroke never generates a wall.
    function strokeJunctions(
      strokes: BoundaryEdge[],
      boundary: BoundaryEdge[]
    ) {
      if (!strokes.length) return
      function vertices({ edge, segment }: BoundaryEdge) {
        const found = own(
          new oc.TopExp_Explorer(edge, oc.TopAbs_ShapeEnum.TopAbs_VERTEX)
        )
        const result = []
        for (; found.More(); found.Next())
          result.push({ vertex: own(found.Current()), segment })
        return result
      }
      const ends = strokes.flatMap(vertices)
      const pairs = []
      for (const { vertex, segment } of boundary.flatMap(vertices)) {
        for (const end of ends) {
          if (vertex.IsSame(end.vertex))
            pairs.push({ stroke: end.segment, boundary: segment })
        }
      }
      return pairs
    }

    function retainLoops(loops: RegionLoop[]) {
      return loops.map(({ wire, edges }) => ({
        wire: retain(oc.TopoDS.Wire(wire)),
        edges: edges.map(({ edge, segment }) => ({
          edge: retain(oc.TopoDS.Edge(edge)),
          segment,
        })),
      }))
    }
    return cells
  })
}

export function selectRegion(
  oc: OpenCascadeInstance,
  plane: SketchPlane,
  cells: Region[],
  cmd: Selection
) {
  if (cmd.type === 'create_region') {
    // Zoo's createRegion indexes the sole bounded cell directly. A
    // construction segment can identify its sketch without bounding it.
    if (cells.length === 1) {
      const index = cmd.intersection_index ?? -1
      return (
        cells.at(index) ?? new Error('No region at that intersection index')
      )
    }
    const candidates = cells.filter(
      ({ loops, junctions }) =>
        (loops[0].edges.some((e) => e.segment === cmd.segment) &&
          loops[0].edges.some((e) => e.segment === cmd.intersection_segment)) ||
        junctions?.some(
          ({ stroke, boundary }) =>
            (stroke === cmd.segment && boundary === cmd.intersection_segment) ||
            (boundary === cmd.segment && stroke === cmd.intersection_segment)
        )
    )
    if (candidates.length === 1) return candidates[0]
    return new Error(
      'Ambiguous or missing sketch region. Select a point inside the region.'
    )
  }
  return regionAtPoint(oc, plane, cells, cmd.query_point)
}

function regionAtPoint(
  oc: OpenCascadeInstance,
  plane: SketchPlane,
  cells: Region[],
  p: Point2d
) {
  return withHandles((own) => {
    const { origin: o, x_axis: x, y_axis: y } = plane
    const point = own(
      new oc.gp_Pnt(
        o.x + p.x * x.x + p.y * y.x,
        o.y + p.x * x.y + p.y * y.y,
        o.z + p.x * x.z + p.y * y.z
      )
    )
    const vertex = own(own(new oc.BRepBuilderAPI_MakeVertex(point)).Vertex())
    const touches = (shape: TopoDS_Shape) => {
      const d = own(new oc.BRepExtrema_DistShapeShape())
      d.LoadS1(vertex)
      d.LoadS2(shape)
      d.Perform()
      return d.IsDone() && d.Value() <= oc.Precision.Confusion()
    }
    // The kernel's shape distance snaps points within Confusion to the
    // wire. A complete circle has a direct inside test even at that scale.
    const circleSide = (loop: RegionLoop) => {
      if (loop.edges.length !== 1) return
      const curve = own(new oc.BRepAdaptor_Curve(loop.edges[0].edge))
      if (
        curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Circle ||
        Math.abs(curve.LastParameter() - curve.FirstParameter() - Math.PI * 2) >
          1e-10
      )
        return
      const circle = own(curve.Circle())
      return point.Distance(own(circle.Location())) - circle.Radius()
    }
    const selected = cells.filter((cell) => {
      const sides = cell.loops.map(circleSide)
      if (sides.every((side): side is number => side !== undefined))
        return sides[0] < 0 && sides.slice(1).every((s) => s > 0)
      if (!touches(cell.face)) return false
      // OCCT classifies both adjacent faces as touching within Confusion.
      // At a single straight edge the oriented tangent distinguishes the
      // material side. Exact hits and ambiguous corners remain unselected.
      const near = cell.loops.filter((loop) => touches(loop.wire))
      if (!near.length) return true
      const edges = near.flatMap((loop) =>
        loop.edges.filter(({ edge }) => touches(edge))
      )
      if (edges.length !== 1) return false
      const edge = edges[0].edge
      const curve = own(new oc.BRepAdaptor_Curve(edge))
      if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line) return false
      const a = own(curve.Value(curve.FirstParameter()))
      const b = own(curve.Value(curve.LastParameter()))
      const surface = own(new oc.BRepAdaptor_Surface(cell.face))
      if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane)
        return false
      const n = own(own(own(surface.Plane()).Axis()).Direction())
      const direction = new Vector3(b.X() - a.X(), b.Y() - a.Y(), b.Z() - a.Z())
      const delta = new Vector3(
        point.X() - a.X(),
        point.Y() - a.Y(),
        point.Z() - a.Z()
      )
      const side = direction.cross(delta).dot(new Vector3(n.X(), n.Y(), n.Z()))
      const reversed =
        edge.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED

      return reversed ? side < 0 : side > 0
    })
    if (selected.length !== 1)
      return new Error(
        'Query point must be strictly inside a bounded sketch region'
      )
    return selected[0]
  })
}

// A face centroid can land in a hole or outside a concave outline. Prefer
// the largest triangles and check the point against the exact trimmed face
// because a triangle chord may cross a curved boundary.
export function regionQueryPoint(
  oc: OpenCascadeInstance,
  plane: SketchPlane,
  cells: Region[],
  cell: Region
) {
  return withHandles((own) => {
    const mesher = own(
      new oc.BRepMesh_IncrementalMesh(cell.face, 0.01, true, 0.15, false)
    )
    if (!mesher.IsDone()) return
    const location = own(new oc.TopLoc_Location())
    const mesh = own(oc.BRep_Tool.Triangulation(cell.face, location, 0))
    if (mesh.isNull()) return
    const transform = own(location.Transformation())
    const nodes = Array.from({ length: mesh.NbNodes() }, (_, i) =>
      withHandles((own) => {
        const node = own(mesh.Node(i + 1))
        node.Transform(transform)
        return new Vector3(node.X(), node.Y(), node.Z()).sub(plane.origin)
      })
    )
    const candidates = Array.from({ length: mesh.NbTriangles() }, (_, i) =>
      withHandles((own) => {
        const { theN1, theN2, theN3 } = own(mesh.Triangle(i + 1)).Get()
        const a = nodes[theN1 - 1],
          b = nodes[theN2 - 1],
          c = nodes[theN3 - 1]
        const area = a.clone().sub(b).cross(c.clone().sub(b)).lengthSq()
        const center = a.clone().add(b).add(c).divideScalar(3)
        return {
          area,
          point: { x: center.dot(plane.x_axis), y: center.dot(plane.y_axis) },
        }
      })
    )
    for (const { area, point } of candidates.sort((a, b) => b.area - a.area)) {
      if (area > 0 && regionAtPoint(oc, plane, cells, point) === cell)
        return point
    }
  })
}
