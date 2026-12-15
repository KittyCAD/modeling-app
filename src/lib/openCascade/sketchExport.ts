import type { EntityReference, Point3d } from '@kittycad/lib'
import type {
  OpenCascadeInstance,
  TopoDS_Face,
  TopoDS_Wire,
  TopoDS_Shape,
} from 'replicad-opencascadejs'
import type {
  KITTYCAD_GLTF_SKETCH_REGION,
  KITTYCAD_GLTF_SKETCH_SEGMENT,
  KIITYCAD_GLTF_VERTEX,
} from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import {
  createEdgeTopology,
  emptyBoundaryRepresentation,
} from '@src/lib/openCascade/edgeTopology'
import {
  buildProfileWire,
  withHandles,
  type Profile,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

type FinishedSketch = {
  sketchId: string
  plane: SketchPlane
  contours: { segments: string[]; regionId?: string; profile: Profile }[]
}
function gltfVector({ x, y, z }: Point3d, scale: number): KIITYCAD_GLTF_VERTEX {
  return [x * scale, z * scale, -y * scale]
}

type ClosedLoop = {
  face: TopoDS_Face
  wire: TopoDS_Wire
  area: number
  loop: number
  regionId: string
}

/** With disjoint boundaries, the nearest enclosing loop is the smallest face containing the wire. */
function holeLoops(oc: OpenCascadeInstance, loops: ClosedLoop[]) {
  const tolerance = oc.Precision.Confusion()
  function distance(a: TopoDS_Shape, b: TopoDS_Shape) {
    return withHandles((own) => {
      const test = own(new oc.BRepExtrema_DistShapeShape())
      test.LoadS1(a)
      test.LoadS2(b)
      test.Perform()
      return test.IsDone()
        ? test.Value()
        : new Error('Could not classify sketch loops')
    })
  }
  const parents = new Map<ClosedLoop, ClosedLoop>()
  for (let i = 0; i < loops.length; i++) {
    for (const other of loops.slice(i + 1)) {
      const loop = loops[i]
      const gap = distance(loop.wire, other.wire)
      if (gap instanceof Error) return gap
      if (gap <= tolerance)
        return new Error(
          'Intersecting or touching sketch loops are not supported'
        )
      const [outer, inner] =
        loop.area > other.area ? [loop, other] : [other, loop]
      const separation = distance(outer.face, inner.wire)
      if (separation instanceof Error) return separation
      if (
        separation <= tolerance &&
        outer.area < (parents.get(inner)?.area ?? Infinity)
      )
        parents.set(inner, outer)
    }
  }
  return loops.map((outer) =>
    loops
      .filter((inner) => parents.get(inner) === outer)
      .map((inner) => inner.loop)
  )
}

/** Append visible sketch wires to the same edge and loop tables that the solid uses. */
export function exportSketches(
  oc: OpenCascadeInstance,
  paths: FinishedSketch[],
  solid?: ReturnType<typeof emptyBoundaryRepresentation>
) {
  const brep = solid
    ? {
        edges: [...solid.edges],
        loops: [...solid.loops],
        curves3D: [...solid.curves3D],
        vertices: [...solid.vertices],
      }
    : emptyBoundaryRepresentation()
  const sketches: KITTYCAD_GLTF_SKETCH_SEGMENT[] = []
  const regions: KITTYCAD_GLTF_SKETCH_REGION[] = []
  const references = new Map<string, EntityReference>()
  for (const path of paths) {
    const error = withHandles((own) => {
      const closed: ClosedLoop[] = []
      for (const contour of path.contours) {
        const wire = buildProfileWire(oc, own, contour.profile, path.plane)
        if (wire instanceof Error) return wire
        const topology = createEdgeTopology(oc, own, [], brep)
        const uses = wire.edges.map((shape, i): [number, number] => {
          const segmentId = contour.segments[i]
          const edge = topology.edgeIndex(shape, segmentId)
          sketches.push({ sketchId: path.sketchId, segmentId, edge })
          return [edge, 1]
        })
        if (!wire.boundary.Closed()) continue
        const makeFace = own(
          new oc.BRepBuilderAPI_MakeFace(wire.boundary, true)
        )
        if (!makeFace.IsDone()) continue
        const face = own(makeFace.Face())
        if (!own(new oc.BRepCheck_Analyzer(face)).IsValid()) continue
        const mass = own(new oc.GProp_GProps())
        oc.BRepGProp.SurfaceProperties(face, mass, false, false)
        closed.push({
          regionId: contour.regionId ?? crypto.randomUUID(),
          wire: wire.boundary,
          face,
          area: Math.abs(mass.Mass()),
          loop: brep.loops.length,
        })
        brep.loops.push({ edges: uses })
      }
      const holes = holeLoops(oc, closed)
      if (holes instanceof Error) return holes
      closed.forEach(({ loop, regionId }, index) => {
        const { origin, x_axis, y_axis } = path.plane
        regions.push({
          regionId,
          sketchId: path.sketchId,
          outerLoop: loop,
          holeLoops: holes[index],
          planeOrigin: gltfVector(origin, 0.001),
          planeXAxis: gltfVector(x_axis, 1),
          planeYAxis: gltfVector(y_axis, 1),
        })
        references.set(regionId, {
          type: 'region',
          region_id: regionId,
          topology_fallback: {
            parent_id: path.sketchId,
            primitive_index: index,
          },
        })
      })
    })
    if (error) return error
  }
  return { brep, extras: { KITTYCAD: { sketches, regions } }, references }
}
