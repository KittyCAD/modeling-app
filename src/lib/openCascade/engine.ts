import { legacyRegionTags } from '@src/lib/openCascade/legacyRegionTags'
import { importStep } from '@src/lib/openCascade/importStep'
import { measure } from '@src/lib/openCascade/measurements'
import { referenceDistance } from '@src/lib/openCascade/referenceDistance'
import { loftBody } from '@src/lib/openCascade/loftBody'
import { involute } from '@src/lib/openCascade/involute'
import { type Helix, onCylinder } from '@src/lib/openCascade/helix'
import {
  closestEdge,
  relativeEdge,
  edgeAxis,
} from '@src/lib/openCascade/edgeQueries'
import {
  facePlane,
  planeData,
  faceCenter,
} from '@src/lib/openCascade/facePlane'
import { Matrix4 } from 'three'
import { legacyArc } from '@src/lib/openCascade/sketchArcs'
import {
  copyProfiles,
  mirrorSketch,
  addSketchHole,
  transformPath,
  type SketchPath,
  type Contour,
} from '@src/lib/openCascade/sketchTransforms'
import {
  childIds,
  flipBody,
  mirrorBodies,
  objectTransform,
  transformBody,
  transformRegion,
  copyBodies,
} from '@src/lib/openCascade/bodyTransforms'
import {
  partitionSketch,
  regionQueryPoint,
  selectRegion,
  sketchCoincidence,
} from '@src/lib/openCascade/regions'
import {
  ExtrusionHistory,
  booleanBodies,
  mergeFaceExtrusion,
} from '@src/lib/openCascade/booleanBodies'
import { deleteFaces, modifyBody } from '@src/lib/openCascade/modifyBody'
import { entityReferenceKey } from '@src/lib/kcl/scene/entityReference'
import { encode } from '@msgpack/msgpack'
import type {
  ModelingCmd,
  ModelingCmdReq,
  ExtrusionFaceInfo,
  WebSocketRequest,
  OkModelingCmdResponse,
} from '@kittycad/lib'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'

import {
  buildBody,
  withHandles,
  type Body,
  type Profile,
  type Section,
  type SketchPlane,
} from '@src/lib/openCascade/geometry'

// Legacy KCL sends one command per selected chamfer edge. A native bevel
// follows a tangent chain and can consume the next selection. Submit the
// edges of one call together, retaining its per-edge command IDs as face IDs.
function* batchOperations(requests: ModelingCmdReq[], rangesJson: string) {
  let ranges: Record<string, number[]> | undefined
  function singleChamfer({ cmd, cmd_id }: ModelingCmdReq) {
    if (
      cmd.type !== 'solid3d_cut_edges' ||
      !('chamfer' in cmd.cut_type) ||
      cmd.edge_ids?.length !== 1 ||
      cmd.extra_face_ids?.length ||
      cmd.version === 'v2'
    )
      return
    ranges ??= JSON.parse(rangesJson || '{}')
    const range = ranges?.[cmd_id]
    if (!range) return
    const { edge_ids, ...settings } = cmd
    return {
      key: JSON.stringify([range, settings]),
      edge: edge_ids[0],
      settings,
    }
  }
  for (let i = 0; i < requests.length; i++) {
    const request = requests[i]
    const first = singleChamfer(request)
    if (!first) {
      yield { ...request, grouped: [] }
      continue
    }
    const edge_ids = [first.edge]
    const extra_face_ids: string[] = []
    while (i + 1 < requests.length) {
      const next = singleChamfer(requests[i + 1])
      if (next?.key !== first.key) break
      edge_ids.push(next.edge)
      i++
      extra_face_ids.push(requests[i].cmd_id)
    }
    yield {
      cmd_id: request.cmd_id,
      cmd: { ...first.settings, edge_ids, extra_face_ids },
      grouped: extra_face_ids,
    }
  }
}

// Match EQUAL_POINTS_DIST_EPSILON in kcl-lib when deciding whether close owns a segment.
const equalPointsDistance = 2 ** -32

function contourProfile(contour: Contour): Profile {
  return contour.circle ?? { type: 'path', points: contour.points }
}

// KCL can lift the pen between consecutive segments of the same sweep.
// Keep their order and source IDs, dropping only repeated start vertices.
function sweepTrajectory([first, ...rest]: Contour[]): Contour | Error {
  if (!first || first.circle)
    return new Error('Expected an open sweep trajectory')
  const points = [...first.points]
  const segments = [...first.segments]
  for (const next of rest) {
    const a = points.at(-1)!
    const b = next.points[0]
    if (next.circle || Math.hypot(a.x - b.x, a.y - b.y) > sketchCoincidence)
      return new Error('Disconnected sweep trajectory')
    points.push(...next.points.slice(1))
    segments.push(...next.segments)
  }
  return { points, segments, sourceSegment: first.sourceSegment }
}

// A solved line may collapse to a point. Keep it in the editable sketch,
// but only give the wire builder edges OCCT can distinguish from vertices.
function withoutCollapsedLines(contour: Contour, tolerance: number): Contour {
  if (contour.circle) return contour
  const points = [contour.points[0]]
  const segments: string[] = []
  for (const [i, segment] of contour.segments.entries()) {
    const start = points.at(-1)!
    const end = contour.points[i + 1]
    if (
      !end.via &&
      !end.controls &&
      Math.hypot(end.x - start.x, end.y - start.y) <= tolerance
    )
      continue
    points.push(end)
    segments.push(segment)
  }
  return { ...contour, points, segments }
}

// A closing line can run back over the previous line. The retraced
// interval encloses no material, but makes an invalid OCCT face. Keep the
// original sketch intact and use the longer segment's ID for any remainder.
function trimClosingOverlap(contour: Contour): Contour {
  const { points, segments } = contour
  const a = points.at(-3),
    b = points.at(-2),
    c = points.at(-1)
  if (
    segments.length < 4 ||
    !a ||
    !b ||
    !c ||
    b.via ||
    b.controls ||
    c.via ||
    c.controls
  )
    return contour
  if (Math.hypot(c.x - points[0].x, c.y - points[0].y) > equalPointsDistance)
    return contour
  const dx = b.x - a.x,
    dy = b.y - a.y
  const ex = c.x - b.x,
    ey = c.y - b.y
  const first = Math.hypot(dx, dy),
    last = Math.hypot(ex, ey)
  if (
    dx * ex + dy * ey >= 0 ||
    Math.abs(dx * ey - dy * ex) > equalPointsDistance * Math.min(first, last)
  )
    return contour
  if (Math.hypot(c.x - a.x, c.y - a.y) <= equalPointsDistance) {
    return {
      ...contour,
      points: points.slice(0, -2),
      segments: segments.slice(0, -2),
    }
  }
  return {
    ...contour,
    points: [...points.slice(0, -2), c],
    segments: [...segments.slice(0, -2), segments.at(first > last ? -2 : -1)!],
  }
}

/** Each pen move begins a contour in the current sketch path. Coordinates are in modeling protocol units (mm). */
export function createOcctEngine(oc: OpenCascadeInstance, signal: AbortSignal) {
  const planes = new Map<string, SketchPlane>()
  let sketchPlane: SketchPlane | undefined
  const helices = new Map<string, Helix>()
  const paths = new Map<string, SketchPath>()
  const retained: { delete(): void }[] = []
  function retain<T extends { delete(): void }>(handle: T) {
    retained.push(handle)
    return handle
  }
  function drawableContours(path: SketchPath) {
    // Dropping a collapsed subtract2d target would promote its first cutter.
    if (path.contours[1]?.holeIndex !== undefined) return path.contours
    const tolerance = oc.Precision.Confusion()
    return path.contours.map((c) => withoutCollapsedLines(c, tolerance))
  }
  function cellsFor(path: SketchPath) {
    if (path.cells) return path.cells
    const cells = partitionSketch(
      oc,
      retain,
      path.plane,
      drawableContours(path)
        .map(trimClosingOverlap)
        .filter((c) => c.segments.length)
        .map((c) => ({
          profile: contourProfile(c),
          segments: c.segments,
          holeIndex: c.holeIndex,
        }))
    )
    if (cells instanceof Error) return cells
    path.cells = cells
    return path.cells
  }
  const regions = new Map<string, Section>()
  const hidden = new Set<string>()
  const bodies = new Map<string, Body>()
  const extrusionHistory = new ExtrusionHistory()
  // KCL keeps the primary output UUID even when a boolean leaves no solid.
  // Appearance can target that result alongside other members of an array.
  const emptyResults = new Set<string>()
  function resolveSketchPlane(id: string) {
    return (
      planes.get(id) ??
      facePlane(oc, bodies, id) ??
      new Error('Sketching requires a planar face')
    )
  }
  function apply(id: string, cmd: ModelingCmd): OkModelingCmdResponse | Error {
    signal.throwIfAborted()
    // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check -- unimplemented commands return a diagnostic below
    switch (cmd.type) {
      // Rust sends the new default planes between the clear command and
      // startNewSession. Clearing them in that callback loses the camera IDs.
      case 'set_kcl_version':
      case 'scene_clear_all':
        planes.clear()
        break
      case 'make_plane':
        planes.set(id, cmd)
        break
      case 'face_is_planar': {
        const plane = facePlane(oc, bodies, cmd.object_id)
        if (plane instanceof Error) return plane
        if (!plane) return { type: cmd.type, data: {} }
        const { origin, x_axis, y_axis } = plane
        planes.set(id, { origin, x_axis, y_axis })
        return { type: cmd.type, data: planeData(plane) }
      }
      case 'enable_sketch_mode': {
        const plane = resolveSketchPlane(cmd.entity_id)
        if (plane instanceof Error) return plane
        sketchPlane = plane
        break
      }
      case 'sketch_mode_disable':
        sketchPlane = undefined
        break
      case 'start_path':
        if (!sketchPlane)
          return new Error('Unsupported OpenCascade sketch plane')
        paths.set(id, { contours: [], plane: sketchPlane })
        break
      case 'move_path_pen': {
        const path = paths.get(cmd.path)
        if (!path || cmd.to.z !== 0)
          return new Error('Unsupported OpenCascade path start')
        path.cells = undefined
        path.contours.push({ points: [cmd.to], segments: [] })
        break
      }
      case 'extend_path': {
        const path = paths.get(cmd.path)
        let contour = path?.contours.at(-1)
        if (!path || !contour)
          return new Error('Unsupported OpenCascade contour')
        path.cells = undefined
        // KCL skips the pen move when consecutive segments share an endpoint.
        // A full turn needs its own wire and leaves the pen where it started.
        const continueAtPen = (previous: Contour) => {
          const next: Contour = {
            points: [previous.points.at(-1)!],
            segments: [],
          }
          path.contours.push(next)
          return next
        }
        if (contour.circle) contour = continueAtPen(contour)
        const s = cmd.segment
        if (s.type === 'line' && s.end.z === 0) {
          const pen = contour.points.at(-1)!
          contour.points.push(
            s.relative
              ? { x: pen.x + s.end.x, y: pen.y + s.end.y, z: 0 }
              : s.end
          )
        } else if (s.type === 'bezier') {
          const pen = contour.points.at(-1)!
          const points = [s.control1, s.control2, s.end]
          if (points.some((p) => p.z !== 0))
            return new Error('Expected a planar Bézier segment')
          const [a, b, end] = points.map((p) =>
            s.relative ? { x: pen.x + p.x, y: pen.y + p.y, z: 0 } : p
          )
          contour.points.push({ ...end, controls: [a, b] })
        } else if (s.type === 'circular_involute') {
          const end = involute(contour.points.at(-1)!, s)
          if (end instanceof Error) return end
          contour.points.push(end)
        } else if (
          s.type === 'arc_to' ||
          s.type === 'tangential_arc' ||
          s.type === 'tangential_arc_to'
        ) {
          const end = legacyArc(contour.points, s)
          if (end instanceof Error) return end
          contour.points.push(end)
        } else if (s.type === 'arc' && !s.relative && s.radius > 0) {
          const radians = (angle: typeof s.start) =>
            angle.value * (angle.unit === 'degrees' ? Math.PI / 180 : 1)
          const start = radians(s.start),
            end = radians(s.end)
          const span = end - start
          if (Math.abs(Math.abs(span) - 2 * Math.PI) < 1e-8) {
            if (contour.segments.length) contour = continueAtPen(contour)
            contour.circle = { type: 'circle', ...s.center, radius: s.radius }
          } else {
            const point = (angle: number) => ({
              x: s.center.x + s.radius * Math.cos(angle),
              y: s.center.y + s.radius * Math.sin(angle),
              z: 0,
            })
            contour.points.push({ ...point(end), via: point(start + span / 2) })
          }
        } else
          return new Error(`Unsupported OpenCascade path segment: ${s.type}`)
        contour.segments.push(id)
        break
      }
      case 'close_path': {
        const path = paths.get(cmd.path_id)
        const contour = path?.contours.at(-1)
        if (!path || !contour)
          return new Error('Missing OpenCascade path start')
        path.closedProfile = { plane: path.plane, outer: contour }
        if (contour.circle) break
        const start = contour.points[0]
        const pen = contour.points.at(-1)!
        if (
          Math.hypot(pen.x - start.x, pen.y - start.y) > equalPointsDistance
        ) {
          path.cells = undefined
          contour.points.push(start)
          contour.segments.push(id)
        }
        break
      }
      case 'solid2d_add_hole': {
        const target = paths.get(cmd.object_id)
        const tool = paths.get(cmd.hole_id)
        if (!target || !tool) return new Error('Unknown subtract2d profile')
        const error = addSketchHole(target, tool)
        if (error) return error
        break
      }
      case 'create_region_from_query_point':
      case 'create_region': {
        const path = paths.get(cmd.object_id)
        if (!path) return new Error('Unknown sketch')
        const cells = cellsFor(path)
        if (cells instanceof Error) return cells
        const region = selectRegion(
          oc,
          path.queryPlane ?? path.plane,
          cells,
          cmd
        )
        if (region instanceof Error) return region
        region.id = id
        const edges = region.loops.flatMap((loop) => loop.edges)
        const curves = edges.map(() => crypto.randomUUID())
        const tags =
          cmd.version === 'V1' ? undefined : legacyRegionTags(path.contours)
        regions.set(id, { curves, plane: path.plane, region })
        return {
          type: cmd.type,
          data: {
            region_mapping: Object.fromEntries(
              edges.map(({ segment }, i) => [
                curves[i],
                tags?.get(segment) ?? segment,
              ])
            ),
          },
        }
      }
      case 'entity_make_helix_from_edge': {
        const line = edgeAxis(oc, paths, regions, bodies, cmd)
        if (line instanceof Error) return line
        const { axis, origin } = line
        return apply(id, {
          ...cmd,
          type: 'entity_make_helix_from_params',
          axis,
          center: origin,
          length: cmd.length ?? Math.hypot(axis.x, axis.y, axis.z),
        })
      }
      case 'entity_make_helix':
      case 'entity_make_helix_from_params': {
        const helix =
          cmd.type === 'entity_make_helix'
            ? withHandles((own) => onCylinder(oc, own, bodies, cmd))
            : cmd
        if (helix instanceof Error) return helix
        const { axis, length, radius, revolutions } = helix
        if (
          !Math.hypot(axis.x, axis.y, axis.z) ||
          !length ||
          !(radius > 0) ||
          !revolutions ||
          Math.abs(revolutions) > 12000
        )
          return new Error('Invalid OpenCascade helix')
        helices.set(id, helix)
        break
      }
      case 'revolve_about_edge': {
        const line = edgeAxis(oc, paths, regions, bodies, cmd)
        if (line instanceof Error) return line
        return apply(id, {
          ...cmd,
          type: 'revolve',
          axis_is_2d: false,
          ...line,
        })
      }
      case 'extrude_to_reference': {
        const { target, reference, ...options } = cmd
        if (!target || options.target_reference)
          return new Error('Expected a sketch extrusion target')
        const path = paths.get(target)
        const section =
          regions.get(target) ??
          (path?.contours[0]
            ? {
                plane: path.plane,
                profile: contourProfile(path.contours[0]),
                curves: path.contours[0].segments,
              }
            : undefined)
        if (!section) return new Error('Unknown extrusion profile')
        const distance = referenceDistance(
          oc,
          section,
          reference,
          planes,
          bodies
        )
        if (distance instanceof Error) return distance
        if (Math.abs(distance) < oc.Precision.Confusion())
          return new Error('Extrusion reference lies in the sketch plane')
        const result = apply(id, {
          ...options,
          type: 'extrude',
          target,
          distance,
        })
        return result instanceof Error ? result : { type: cmd.type, data: {} }
      }
      case 'twist_extrude':
      case 'extrude':
      case 'revolve':
      case 'loft':
      case 'sweep': {
        const bodyId = cmd.type === 'loft' ? id : (cmd.target ?? id)
        if (bodies.has(bodyId))
          return new Error('OpenCascade body already exists')
        if (
          cmd.type === 'extrude' &&
          (!cmd.distance ||
            cmd.draft_angle ||
            cmd.direction ||
            cmd.direction_reference ||
            cmd.target_reference ||
            cmd.faces)
        )
          return new Error('Unsupported OpenCascade extrusion options')
        if (
          cmd.type === 'loft' &&
          (cmd.base_curve_index != null ||
            cmd.v_degree < 1 ||
            cmd.v_degree > 25)
        )
          return new Error('Unsupported loft options')
        const helix =
          cmd.type === 'sweep' ? helices.get(cmd.trajectory) : undefined
        const ids =
          cmd.type === 'loft'
            ? cmd.section_ids
            : cmd.type === 'sweep'
              ? helix
                ? [cmd.target]
                : [cmd.target, cmd.trajectory]
              : [cmd.target]
        const sections = []
        for (const target of ids) {
          if (!target) return new Error('Missing OpenCascade profile')
          const region = regions.get(target)
          if (region) {
            sections.push(region)
            continue
          }
          const path = paths.get(target)
          if (path?.contours[1]?.holeIndex !== undefined) {
            const cells = cellsFor(path)
            if (cells instanceof Error) return cells
            if (!cells.length)
              return new Error('subtract2d removed the entire profile')
            if (
              cells.length > 1 &&
              (cmd.type !== 'extrude' || cmd.body_type === 'surface')
            )
              return new Error(
                'Disconnected sketch regions require a solid extrusion'
              )
            for (const region of cells)
              sections.push({
                region,
                plane: path.plane,
                curves: region.loops.flatMap((loop) =>
                  loop.edges.map((e) => e.segment)
                ),
              })
            continue
          }
          const sheets = cmd.type === 'extrude' && cmd.body_type === 'surface'
          if (!path) return new Error('Missing OpenCascade path')
          let contours = path.contours
          if (
            cmd.type === 'sweep' &&
            target === cmd.trajectory &&
            contours.length > 1
          ) {
            const trajectory = sweepTrajectory(contours)
            if (trajectory instanceof Error) return trajectory
            contours = [trajectory]
          }
          if (!sheets && contours.length !== 1)
            return new Error('Unsupported OpenCascade profile')
          for (const original of contours) {
            if (sheets && !original.segments.length) continue
            const contour =
              cmd.body_type !== 'surface' &&
              (cmd.type === 'extrude' || cmd.type === 'revolve')
                ? trimClosingOverlap(original)
                : original
            sections.push({
              profile: contourProfile(contour),
              plane: path.plane,
              curves: contour.segments,
              sourceSegment: contour.sourceSegment ?? contour.segments[0],
            })
          }
        }
        const result =
          cmd.type === 'loft' || cmd.type === 'twist_extrude'
            ? loftBody(oc, sections, cmd)
            : buildBody(oc, sections, cmd, { helix })
        if (result instanceof Error) return result
        const support = sections[0].plane.support
        if (
          support &&
          cmd.type === 'extrude' &&
          cmd.extrude_method !== 'new' &&
          !result.surface
        ) {
          const error = mergeFaceExtrusion(
            oc,
            bodies,
            support,
            bodyId,
            result,
            cmd.distance,
            extrusionHistory
          )
          if (error) return error
          break
        }
        bodies.set(bodyId, result)
        if (cmd.type === 'loft')
          return { type: cmd.type, data: { solid_id: id } }
        break
      }
      case 'boolean_union':
      case 'boolean_subtract':
      case 'boolean_intersection': {
        const result = booleanBodies(oc, bodies, id, cmd)
        if (result instanceof Error) return result
        if (!bodies.has(id)) emptyResults.add(id)
        return { type: cmd.type, data: result }
      }
      // Indices are local to a single body's exported topology. They can
      // change after an edit, so return the UUID used by viewport picking.
      case 'solid3d_get_edge_uuid':
      case 'bounding_box':
        return (
          measure(oc, [...bodies], cmd) ??
          new Error('Unavailable modeling measurement')
        )
      case 'solid3d_get_face_uuid': {
        const face = bodies.get(cmd.object_id)?.mesh.groups[cmd.face_index]
        if (!face)
          return new Error('No such face exists at the requested index')
        return { type: cmd.type, data: { face_id: face.info.face_id } }
      }
      case 'closest_edge': {
        const edge_id = closestEdge(oc, bodies, cmd)
        if (edge_id instanceof Error) return edge_id
        return { type: cmd.type, data: { edge_id } }
      }
      case 'query_entity_type': {
        for (const body of bodies.values()) {
          const reference = body.mesh.topology.references.get(cmd.entity_id)
          if (reference) return { type: cmd.type, data: { reference } }
        }
        return new Error('Unknown OpenCascade edge reference')
      }
      case 'solid3d_get_next_adjacent_edge':
      case 'solid3d_get_prev_adjacent_edge':
      case 'solid3d_get_opposite_edge': {
        const body = bodies.get(cmd.object_id)
        if (!body) return new Error('Unknown OpenCascade edge query body')
        const edge = relativeEdge(body, cmd)
        if (edge instanceof Error) return edge
        if (cmd.type === 'solid3d_get_opposite_edge') {
          if (!edge) return new Error('The given edge has no opposite edge')
          return { type: cmd.type, data: { edge } }
        }
        return { type: cmd.type, data: { edge } }
      }
      case 'solid3d_get_common_edge': {
        const key = entityReferenceKey({
          type: 'edge',
          side_faces: cmd.face_ids,
        })!
        return {
          type: cmd.type,
          data: { edge: bodies.get(cmd.object_id)?.mesh.topology.ids.get(key) },
        }
      }
      case 'solid3d_get_all_edge_faces': {
        const faces = bodies
          .get(cmd.object_id)
          ?.mesh.topology.references.get(cmd.edge_id)?.side_faces
        if (!faces) return new Error('Unknown OpenCascade edge')
        return { type: cmd.type, data: { faces } }
      }
      case 'entity_delete_children': {
        const body = bodies.get(cmd.entity_id)
        if (!body)
          return new Error('Unknown OpenCascade body for face deletion')
        const next = deleteFaces(oc, body, cmd.child_entity_ids)
        if (next instanceof Error) return next
        body.mesh.native.dispose()
        bodies.set(cmd.entity_id, next)
        return { type: cmd.type, data: {} }
      }
      case 'solid3d_cut_edges':
      case 'solid3d_cut_edge_references':
      case 'solid3d_shell_face': {
        const solid = bodies.get(cmd.object_id)
        if (!solid || solid.surface)
          return new Error('Expected an OpenCascade solid')
        let next = modifyBody(oc, solid, id, cmd)
        if (next instanceof Error && cmd.type === 'solid3d_cut_edges') {
          next = extrusionHistory.fillet(oc, solid, id, cmd) ?? next
        }
        if (next instanceof Error) return next
        solid.mesh.native.dispose()
        bodies.set(cmd.object_id, next)
        break
      }
      case 'solid3d_get_extrusion_face_info': {
        const groups = bodies.get(cmd.object_id)?.mesh.groups ?? []
        const source = groups.find(
          (g) => cmd.edge_id && g.info.curve_id === cmd.edge_id
        )?.info
        const faces: ExtrusionFaceInfo[] = groups
          .filter(
            (g) => !source?.featureId || g.info.featureId === source.featureId
          )
          .map(({ info: { face_id, cap, curve_id } }) => ({
            face_id,
            cap,
            curve_id,
          }))
        // A flush merge consumes the supporting face. Its ID still names
        // the start cap in KCL history, even though it is no longer pickable.
        if (source?.supportId && !faces.some((f) => f.cap === 'bottom'))
          faces.push({ face_id: source.supportId, cap: 'bottom' })
        return { type: cmd.type, data: { faces } }
      }
      case 'solid3d_get_adjacency_info':
        return {
          type: cmd.type,
          data: { edges: bodies.get(cmd.object_id)?.adjacency ?? [] },
        }
      case 'object_set_material_params_pbr': {
        if (emptyResults.has(cmd.object_id)) break
        const body = bodies.get(cmd.object_id)
        if (!body)
          return new Error('Expected an OpenCascade body for appearance')
        body.material = cmd
        break
      }
      case 'solid3d_flip': {
        const body = bodies.get(cmd.object_id)
        if (!body) return new Error('Unknown OpenCascade body to flip')
        const next = flipBody(oc, body)
        if (next instanceof Error) return next
        bodies.set(cmd.object_id, next)
        body.mesh.native.dispose()
        break
      }
      case 'set_object_transform': {
        const body = bodies.get(cmd.object_id)
        if (!body) {
          const section = regions.get(cmd.object_id)
          if (!section) {
            const path = paths.get(cmd.object_id)
            if (!path) return new Error('Unknown OpenCascade transform target')
            const { x, y, z } = path.plane.origin
            const frame = path.frame ?? new Matrix4().setPosition(x, y, z)
            const matrix = objectTransform(frame, cmd.transforms)
            if (matrix instanceof Error) return matrix
            const next = transformPath({ ...path, frame }, matrix, false)
            if (next instanceof Error) return next
            paths.set(cmd.object_id, next)
            break
          }
          const moved = transformRegion(oc, retain, section, cmd.transforms)
          if (moved instanceof Error) return moved
          regions.set(cmd.object_id, moved)
          break
        }
        const matrix = objectTransform(
          body.frame ?? new Matrix4(),
          cmd.transforms
        )
        if (matrix instanceof Error) return matrix
        const next = transformBody(oc, body, matrix, 'transform')
        if (next instanceof Error) return next
        bodies.set(cmd.object_id, next)
        body.mesh.native.dispose()
        break
      }
      case 'entity_get_all_child_uuids': {
        const body = bodies.get(cmd.entity_id)
        const ids = body
          ? childIds(body)
          : (regions.get(cmd.entity_id)?.curves ??
            paths.get(cmd.entity_id)?.contours.flatMap((c) => c.segments))
        if (!ids) return new Error('Unknown OpenCascade entity')
        return { type: cmd.type, data: { entity_ids: ids } }
      }
      case 'entity_mirror_across': {
        const { across } = cmd
        const mirrorPlane = () => {
          if ('plane' in across) {
            const plane = resolveSketchPlane(across.plane.id)
            if (plane instanceof Error) return plane
            return { origin: plane.origin, axis: planeData(plane).z_axis }
          }
          if ('axis' in across)
            return { origin: across.axis.point, axis: across.axis.axis }
          return edgeAxis(
            oc,
            paths,
            regions,
            bodies,
            'edge' in across
              ? { edge_id: across.edge.id }
              : { edge_reference: across.edge_reference.reference }
          )
        }
        const plane = mirrorPlane()
        if (plane instanceof Error) return plane
        const copies = mirrorBodies(
          oc,
          bodies,
          cmd.ids,
          plane.origin,
          plane.axis
        )
        if (copies instanceof Error) return copies
        return { type: cmd.type, data: { entity_face_edge_ids: copies } }
      }
      case 'entity_mirror': {
        const copies = []
        for (const source of cmd.ids) {
          const path = paths.get(source)
          if (!path) return new Error('Unknown OpenCascade sketch to mirror')
          const result = mirrorSketch(path, cmd.axis, cmd.point)
          if (result instanceof Error) return result
          const object_id = result.joined ? source : crypto.randomUUID()
          paths.set(object_id, result.sketch)
          copies.push({
            object_id,
            faces: [],
            edges: result.sketch.contours.flatMap((c) => c.segments),
          })
        }
        return { type: cmd.type, data: { entity_face_edge_ids: copies } }
      }
      case 'entity_clone':
      case 'entity_linear_pattern':
      case 'entity_linear_pattern_transform':
      case 'entity_circular_pattern': {
        const copies = bodies.has(cmd.entity_id)
          ? copyBodies(oc, bodies, id, cmd)
          : copyProfiles(oc, retain, paths, regions, id, cmd)
        if (copies instanceof Error) return copies
        if (cmd.type === 'entity_clone')
          return { type: cmd.type, data: { face_edge_ids: copies } }
        return { type: cmd.type, data: { entity_face_edge_ids: copies } }
      }
      case 'import_files': {
        const body = importStep(oc, cmd)
        if (body instanceof Error) return body
        bodies.set(id, body)
        return { type: cmd.type, data: { object_id: id } }
      }
      case 'new_annotation':
        // KCL writes the definition into the artifact graph. MbdRenderer
        // attaches it to the GLB after loading the native faces and edges.
        if (cmd.annotation_type !== 't3d')
          return new Error('Expected a 3D modeling annotation')
        return { type: cmd.type, data: {} }
      case 'object_visible':
        if (cmd.hidden) hidden.add(cmd.object_id)
        else hidden.delete(cmd.object_id)
        break
      case 'begin_execution':
      case 'end_execution':
      case 'edge_lines_visible':
      case 'set_grid_scale':
      case 'set_default_system_properties':
      case 'object_bring_to_front':
        break
      default:
        return new Error(
          `Unsupported OpenCascade modeling command: ${cmd.type}`
        )
    }
    return { type: 'empty' }
  }
  function dispatch(id: string, _range: string, json: string, ranges = '') {
    const request: WebSocketRequest = JSON.parse(json)
    if (request.type === 'modeling_cmd_req') {
      const response = apply(request.cmd_id, request.cmd)
      if (response instanceof Error) return response
      return encode({
        success: true,
        request_id: id,
        resp: { type: 'modeling', data: { modeling_response: response } },
      })
    }
    if (request.type !== 'modeling_cmd_batch_req')
      return new Error(`Unexpected request: ${request.type}`)
    const responses: Record<string, { response: OkModelingCmdResponse }> = {}
    for (const { cmd_id, cmd, grouped } of batchOperations(
      request.requests,
      ranges
    )) {
      const response = apply(cmd_id, cmd)
      if (response instanceof Error) return response
      responses[cmd_id] = { response }
      for (const other of grouped) responses[other] = { response }
    }
    return encode({
      success: true,
      request_id: id,
      resp: { type: 'modeling_batch', data: { responses } },
    })
  }
  function dispose() {
    extrusionHistory.clear()
    for (const body of bodies.values()) body.mesh.native.dispose()
    bodies.clear()
    emptyResults.clear()
    for (const handle of retained.splice(0).reverse()) handle.delete()
  }
  // Camera requests must not change the active path of a KCL execution.
  let cameraPlane: SketchPlane | undefined
  function sceneCommand(
    cmd: ModelingCmd
  ): OkModelingCmdResponse | Error | undefined {
    if (
      cmd.type === 'region_get_resolvable_intersection_info' ||
      cmd.type === 'region_get_query_point' ||
      cmd.type === 'entity_get_parent_id'
    ) {
      const id =
        cmd.type === 'entity_get_parent_id' ? cmd.entity_id : cmd.region_id
      for (const [entity_id, path] of paths) {
        const cells = path.cells
        const cell = cells?.find((c) => c.id === id)
        if (!cells || !cell) continue
        if (cmd.type === 'entity_get_parent_id')
          return { type: cmd.type, data: { entity_id } }
        if (cmd.type === 'region_get_query_point') {
          const query_point = regionQueryPoint(
            oc,
            path.queryPlane ?? path.plane,
            cells,
            cell
          )
          return query_point
            ? { type: cmd.type, data: { query_point } }
            : undefined
        }
        // The outer circle identifies a disk or annulus. Split arcs may
        // belong to several cells, so let selection request a point instead.
        const edges = cell.loops[0].edges
        const segment = edges[0]?.segment
        if (
          edges.length !== 1 ||
          !segment ||
          !path.contours.some((c) => c.circle && c.segments[0] === segment) ||
          cells.some(
            (c) =>
              c !== cell && c.loops[0].edges.some((e) => e.segment === segment)
          )
        )
          return
        return {
          type: cmd.type,
          data: {
            segment,
            intersection_segment: segment,
            intersection_index: 0,
            intersection_count: 1,
            curve_clockwise: false,
          },
        }
      }
    }
    if (cmd.type === 'enable_sketch_mode') {
      const plane = resolveSketchPlane(cmd.entity_id)
      cameraPlane = undefined
      if (plane instanceof Error) return plane
      cameraPlane = plane
      return { type: cmd.type, data: {} }
    }
    if (cmd.type === 'get_sketch_mode_plane') {
      if (!cameraPlane) return new Error('No active OpenCascade sketch plane')
      return { type: cmd.type, data: planeData(cameraPlane) }
    }
    if (cmd.type === 'sketch_mode_disable') {
      cameraPlane = undefined
      return { type: cmd.type, data: {} }
    }
    if (cmd.type === 'face_get_center') {
      const pos = faceCenter(oc, bodies, cmd.object_id)
      if (pos instanceof Error) return pos
      return { type: cmd.type, data: { pos } }
    }
  }
  return {
    sceneCommand,
    dispose,
    get hasSketchGeometry() {
      return [...paths.values()].some((path) =>
        path.contours.some((c) => c.segments.length > 0)
      )
    },
    get sketches() {
      return [...paths]
        .filter(([id]) => !hidden.has(id))
        .map(([sketchId, path]) => ({
          sketchId,
          plane: path.plane,
          cells: cellsFor(path),
          contours: drawableContours(path)
            .filter((c) => c.segments.length)
            .map((c) => ({
              holeIndex: c.holeIndex,
              segments: c.segments,
              profile: contourProfile(c),
            })),
        }))
    },
    get visibleBodies() {
      return [...bodies].filter(([id]) => !hidden.has(id))
    },
    engineSessionId: undefined,
    geometryOnly: true,
    startNewSession: async () => {
      helices.clear()
      paths.clear()
      hidden.clear()
      regions.clear()
      dispose()
      cameraPlane = undefined
      sketchPlane = undefined
    },
    trackExecution: () => () => {},
    waitForAllModelingCommands: async () => [],
    sendModelingCommandFromWasm: async (
      id: string,
      range: string,
      json: string,
      ranges = ''
    ) => {
      const result = dispatch(id, range, json, ranges)
      return result instanceof Error ? Promise.reject(result) : result
    },
    fireModelingCommandFromWasm: (id: string, range: string, json: string) => {
      const result = dispatch(id, range, json)
      // KCL waits for a response by command ID even when importing fails.
      return result instanceof Error
        ? encode({
            success: false,
            request_id: id,
            errors: [{ error_code: 'bad_request', message: result.message }],
          })
        : result
    },
  }
}
