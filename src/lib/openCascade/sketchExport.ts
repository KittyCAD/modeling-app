import type { EntityReference, Point3d } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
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
  segments: string[]
  regionId?: string
  profile: Profile
}
function gltfVector({ x, y, z }: Point3d, scale: number): KIITYCAD_GLTF_VERTEX {
  return [x * scale, z * scale, -y * scale]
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
      const wire = buildProfileWire(oc, own, path.profile, path.plane)
      if (wire instanceof Error) return wire
      const topology = createEdgeTopology(oc, own, [], brep)
      const uses = wire.edges.map((shape, i): [number, number] => {
        const segmentId = path.segments[i]
        const edge = topology.edgeIndex(shape, segmentId)
        sketches.push({ sketchId: path.sketchId, segmentId, edge })
        return [edge, 1]
      })
      if (!wire.boundary.Closed()) return
      const makeFace = own(new oc.BRepBuilderAPI_MakeFace(wire.boundary, true))
      if (!makeFace.IsDone()) return
      const face = own(makeFace.Face())
      if (!own(new oc.BRepCheck_Analyzer(face)).IsValid()) return
      const regionId = path.regionId ?? crypto.randomUUID()
      const { origin, x_axis, y_axis } = path.plane
      regions.push({
        regionId,
        sketchId: path.sketchId,
        outerLoop: brep.loops.length,
        holeLoops: [],
        planeOrigin: gltfVector(origin, 0.001),
        planeXAxis: gltfVector(x_axis, 1),
        planeYAxis: gltfVector(y_axis, 1),
      })
      brep.loops.push({ edges: uses })
      references.set(regionId, {
        type: 'region',
        region_id: regionId,
        topology_fallback: { parent_id: path.sketchId, primitive_index: 0 },
      })
    })
    if (error) return error
  }
  return { brep, extras: { KITTYCAD: { sketches, regions } }, references }
}
