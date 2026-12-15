import type { ModelingCmd } from '@kittycad/lib'
import { Vector3 } from 'three'
import type { SketchPath } from '@src/lib/openCascade/sketchTransforms'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import type { OpenCascadeInstance, TopoDS_Shape } from 'replicad-opencascadejs'
import {
  type Body,
  type Section,
  withHandles,
} from '@src/lib/openCascade/geometry'

type RelativeEdge = Extract<
  ModelingCmd,
  {
    type:
      | 'solid3d_get_next_adjacent_edge'
      | 'solid3d_get_prev_adjacent_edge'
      | 'solid3d_get_opposite_edge'
  }
>

// Measure against trimmed native edges, including arcs and circular rims.
// Iterating the selectable edges excludes periodic seams and breaks ties in export order.
export function closestEdge(
  oc: OpenCascadeInstance,
  bodies: Map<string, Body>,
  cmd: Extract<ModelingCmd, { type: 'closest_edge' }>
) {
  return withHandles((own) => {
    const { x, y, z } = cmd.closest_to
    const vertex = own(
      own(
        new oc.BRepBuilderAPI_MakeVertex(own(new oc.gp_Pnt(x, y, z)))
      ).Vertex()
    )
    const distance = own(new oc.BRepExtrema_DistShapeShape())
    distance.LoadS1(vertex)
    let best = Infinity
    let closest: string | undefined
    for (const [id, body] of bodies) {
      if (cmd.object_id && id !== cmd.object_id) continue
      for (const [uuid, edge] of body.mesh.native.edges) {
        distance.LoadS2(edge)
        distance.Perform()
        if (!distance.IsDone())
          return new Error('Could not measure distance to OpenCascade edge')
        const d = distance.Value()
        if (d < best) {
          best = d
          closest = uuid
          if (!d) return closest
        }
      }
    }
    return closest
  })
}

export function relativeEdge(body: Body, cmd: RelativeEdge) {
  const { edge_id, face_id } = cmd
  const face = body.mesh.groups.find((g) => g.info.face_id === face_id)
  if (!face) return new Error('Unknown OpenCascade edge query face')
  const { brep } = body.mesh.topology
  const opposite = cmd.type === 'solid3d_get_opposite_edge'
  const next = cmd.type === 'solid3d_get_next_adjacent_edge'
  // Extrusions track the source path direction, including after cloning and merging.
  // A merge may split the tagged base edge. The wall keeps the generating
  // curve ID even when a different fragment acquired the base-edge reference.
  const row = body.adjacency.find(
    (a) =>
      (a.original_info?.edge_id === edge_id &&
        a.original_info.faces[0] === face_id) ||
      (face.info.curve_id === edge_id && a.opposite_info?.faces[0] === face_id)
  )
  if (row) {
    const match = opposite
      ? row.opposite_info
      : next
        ? row.adjacent_info
        : row.previous_adjacent_info
    if (match) return match.edge_id
  }
  // After a cut only the current face loops are authoritative. Never cross a hole.
  for (const [loop] of face.loops) {
    const uses = brep.loops[loop].edges
    const i = uses.findIndex(
      ([e]) => brep.edges[e].extras.KITTYCAD.uuid === edge_id
    )
    if (i < 0) continue
    if (uses.length === 1) {
      // Periodic seams are omitted from the GLB. A complete cylindrical
      // wall therefore has two circular loops instead of four trim uses.
      if (
        !opposite ||
        face.surface?.type !== 'cylinder' ||
        face.loops.length !== 2
      )
        return undefined
      const other = face.loops.find(([id]) => id !== loop)
      if (!other) return undefined
      const rim = brep.loops[other[0]].edges
      if (rim.length !== 1 || !brep.edges[rim[0][0]].closed) return undefined
      return brep.edges[rim[0][0]].extras.KITTYCAD.uuid
    }
    if (opposite && uses.length !== 4) return undefined
    const step = opposite ? 2 : (next ? 1 : -1) * uses[i][1]
    const [index] = uses[(i + step + uses.length) % uses.length]
    return brep.edges[index].extras.KITTYCAD.uuid
  }
  return new Error('Edge does not belong to the requested OpenCascade face')
}

// Resolve a directed line in world millimeters before applying the same
// signed angular extents used for an explicit revolution axis.
export function revolutionAxis(
  oc: OpenCascadeInstance,
  paths: Map<string, SketchPath>,
  regions: Map<string, Section>,
  bodies: Map<string, Body>,
  cmd: Extract<ModelingCmd, { type: 'revolve_about_edge' }>
) {
  const ref = cmd.edge_reference
  if (!ref && cmd.edge_id) {
    for (const { plane, contours } of paths.values()) {
      for (const contour of contours) {
        const i = contour.segments.indexOf(cmd.edge_id)
        if (i < 0) continue
        const a = contour.points[i],
          b = contour.points[i + 1]
        if (contour.circle || b.via)
          return new Error('Revolution requires a straight edge')
        const world = (u: number, v: number) =>
          new Vector3()
            .copy(plane.x_axis)
            .multiplyScalar(u)
            .addScaledVector(plane.y_axis, v)
        return {
          origin: world(a.x, a.y).add(plane.origin),
          axis: world(b.x - a.x, b.y - a.y),
        }
      }
    }
  }
  return withHandles((own) => {
    const line = (shape: TopoDS_Shape) => {
      const curve = own(new oc.BRepAdaptor_Curve(own(oc.TopoDS.Edge(shape))))
      if (curve.GetType() !== oc.GeomAbs_CurveType.GeomAbs_Line)
        return new Error('Revolution requires a straight edge')
      const a = own(curve.Value(curve.FirstParameter()))
      const b = own(curve.Value(curve.LastParameter()))
      return {
        origin: { x: a.X(), y: a.Y(), z: a.Z() },
        axis: { x: b.X() - a.X(), y: b.Y() - a.Y(), z: b.Z() - a.Z() },
      }
    }
    if (!ref && cmd.edge_id) {
      for (const section of regions.values()) {
        const i = section.curves.indexOf(cmd.edge_id)
        if (i >= 0 && 'region' in section)
          return line(
            section.region.loops.flatMap((loop) => loop.edges)[i].edge
          )
      }
    }
    for (const { mesh } of bodies.values()) {
      const id = ref
        ? mesh.topology.ids.get(entityReferenceKey({ type: 'edge', ...ref })!)
        : cmd.edge_id
      const shape = id && mesh.native.edges.get(id)
      if (shape) return line(shape)
    }
    return new Error('Unknown OpenCascade revolution axis')
  })
}
