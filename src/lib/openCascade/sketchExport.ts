import type { EntityReference, Point3d } from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import type { Region, SketchContour } from '@src/lib/openCascade/regions'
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
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

type FinishedSketch = {
  sketchId: string
  plane: SketchPlane
  contours: SketchContour[]
  cells: Region[] | Error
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
      if (path.cells instanceof Error) return path.cells
      for (const contour of path.contours) {
        const wire = buildProfileWire(oc, own, contour.profile, path.plane)
        if (wire instanceof Error) return wire
        const topology = createEdgeTopology(oc, own, [], brep)
        wire.edges.forEach((shape, i) => {
          const segmentId = contour.segments[i]
          const edge = topology.edgeIndex(shape, segmentId)
          sketches.push({
            sketchId: path.sketchId,
            segmentId,
            edge,
            holeIndex: contour.holeIndex,
          })
        })
      }
      const topology = createEdgeTopology(oc, own, [], brep)
      const indices = new Map<string, number>()
      for (const [index, cell] of path.cells.entries()) {
        const regionId = cell.id
        const boundaries: number[] = []
        for (const { edges } of cell.loops) {
          const uses = edges.map(({ edge }): [number, number] => [
            topology.edgeIndex(edge),
            edge.Orientation() === oc.TopAbs_Orientation.TopAbs_FORWARD
              ? 1
              : -1,
          ])
          const key = uses
            .map(([i]) => i)
            .sort((a, b) => a - b)
            .join(',')
          let loop = indices.get(key)
          if (loop === undefined) {
            const result = topology.appendLoops(uses)
            if (result instanceof Error) return result
            loop = result[0][0]
            indices.set(key, loop)
          }
          boundaries.push(loop)
        }
        const { origin, x_axis, y_axis } = path.plane
        regions.push({
          regionId,
          sketchId: path.sketchId,
          outerLoop: boundaries[0],
          holeLoops: boundaries.slice(1),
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
      }
    })
    if (error) return error
  }
  return { brep, extras: { KITTYCAD: { sketches, regions } }, references }
}
